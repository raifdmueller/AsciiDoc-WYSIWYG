/** Working Copy Adapter: anti-corruption layer around the file system and `git` (arc42 chapter 5). */
import { hasDocumentExtension, isGitSegment } from "../../../shared/document-path.ts";
import { extensionType } from "../../../shared/image-type.ts";
import { comparisonKey, newFilePathProblem } from "../../../shared/new-file-path.ts";
import {
  type Change,
  type DocumentFile,
  type DocumentStatus,
  type FetchedTip,
  type FetchResult,
  type GitState,
  type HandoverWorkingCopy,
  type HeadState,
  type Incoming,
  NETWORK_TIMEOUT_MS,
  type NewFile,
  type NewPathState,
  type PrepareResult,
  type PublishingWorkingCopy,
  type PublishTarget,
  type PushResult,
  type PushTarget,
  type Readiness,
  type RemoteBranchTip,
  type SavingWorkingCopy,
  type SearchLimit,
  type Snapshot,
  WorkingCopyFailure,
} from "../domain/working-copy.ts";
import { logged } from "../domain/publish.ts";
import { MAX_DOCUMENT_BYTES, revisionOf } from "../domain/document-service.ts";
import type { GitCli, GitResult } from "./git-cli.ts";
import { allowedLocalSetting } from "./git-config-allow-list.ts";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isLocalPath } from "../domain/remote-display.ts";
import { writeFully } from "./write-fully.ts";
import type { Mode } from "../../../shared/mode.ts";

interface Resolved {
  root: string;
  real: string;
  relative: string;
  size: number;
}

export class GitWorkingCopy
  implements SavingWorkingCopy, PublishingWorkingCopy, HandoverWorkingCopy {
  constructor(
    private readonly git: GitCli,
    private readonly project: string,
    private readonly log: (line: string) => void = () => {},
    private readonly networkTimeoutMs = NETWORK_TIMEOUT_MS,
  ) {}

  async readiness(mode: Mode = "wiki"): Promise<Readiness> {
    const root = await realPathOrNull(this.project);
    const top = await this.git.run(this.project, ["rev-parse", "--show-toplevel"]);
    if (root === null || top.code !== 0) return { ready: false, reason: "not-a-working-copy" };
    if ((await realPathOrNull(top.stdout.trim())) !== root) {
      return { ready: false, reason: "not-top-level" };
    }
    const unsafe = await this.unsafeLocalSetting(root);
    if (unsafe !== null) return { ready: false, reason: "unsafe-configuration", detail: unsafe };
    // SUC-01-R3: Git mode starts without upstream or with local commits; gitState reports them.
    if (mode === "git") return { ready: true, root, name: baseName(root) };
    const upstream = await this.git.run(root, ["rev-parse", "--verify", "--quiet", "@{upstream}"]);
    if (upstream.code !== 0) return { ready: false, reason: "no-upstream" };
    const ahead = await this.git.run(root, ["rev-list", "--count", "@{upstream}..HEAD"]);
    if (ahead.code !== 0 || ahead.stdout.trim() !== "0") {
      return { ready: false, reason: "unshared-commits" };
    }
    return { ready: true, root, name: baseName(root) };
  }

  /** SUC-02-R3: branch, upstream and SM-05 state from local Git calls; never fetches. */
  async gitState(): Promise<GitState> {
    const root = await this.root();
    const head = await this.git.run(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    const branch = head.code === 0 ? head.stdout.trim() : null;
    if (branch === null) {
      return { branch: null, upstream: null, publish: "no-branch", workingCopy: "ready" };
    }
    const up = await this.git.run(root, [
      "rev-parse",
      "--abbrev-ref",
      "--symbolic-full-name",
      "@{upstream}",
    ]);
    if (up.code !== 0) {
      return { branch, upstream: null, publish: "no-upstream", workingCopy: "ready" };
    }
    const upstream = up.stdout.trim();
    const counts = await this.git.run(root, [
      "rev-list",
      "--left-right",
      "--count",
      "HEAD...@{upstream}",
    ]);
    const [ahead, behind] = counts.stdout.trim().split(/\s+/).map(Number);
    const workingCopy = counts.code !== 0 || !Number.isInteger(ahead) || !Number.isInteger(behind)
      ? "not-ready"
      : ahead > 0
      ? "diverged"
      : behind > 0
      ? "behind"
      : "ready";
    return { branch, upstream, publish: "possible", workingCopy };
  }

  /** BR-84: where the clone lock lives, inside the Git directory so no worktree file appears. */
  cloneLockPath(): Promise<string> {
    return this.gitPath("asciidoc-wysiwyg/serve.lock");
  }

  /** BR-63: the draft record lives only under the Git directory. */
  draftRecordPath(): Promise<string> {
    return this.gitPath("asciidoc-wysiwyg/drafts.json");
  }

  private async gitPath(name: string): Promise<string> {
    const root = await this.root();
    const r = await this.git.run(root, ["rev-parse", "--git-path", name]);
    if (r.code !== 0) throw new WorkingCopyFailure(`git rev-parse --git-path failed: ${r.stderr}`);
    const path = r.stdout.replace(/\r?\n$/, "");
    return /^([A-Za-z]:)?[\\/]/.test(path) ? path : `${root}/${path}`;
  }

  /**
   * T-013, OWASP review F-1, BR-132: the first key of the working copy's own configuration (scopes
   * local and worktree, includes followed) that VR-28 does not allow. The machine's own system and
   * global configuration is trusted.
   */
  private async unsafeLocalSetting(root: string): Promise<string | null> {
    const r = await this.git.run(root, ["config", "--list", "--show-scope", "-z"]);
    if (r.code !== 0) throw failure("config", r);
    const own: [string, string][] = [];
    const fields = r.stdout.split("\0");
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const scope = fields[i];
      const newline = fields[i + 1].indexOf("\n");
      const name = (newline < 0 ? fields[i + 1] : fields[i + 1].slice(0, newline)).toLowerCase();
      if (scope !== "local" && scope !== "worktree") continue;
      if (!allowedLocalSetting(name)) return name;
      own.push([name, newline < 0 ? "" : fields[i + 1].slice(newline + 1)]);
    }
    return await this.remoteInsideClone(root, own);
  }

  /**
   * BR-135, T-033: the first `remote.<name>.url` or `pushurl` that is a local path leading into the
   * working copy or its Git directory. Git runs the hooks of a local remote without the backend's
   * `core.hooksPath`; for a remote inside the clone, those are the clone's own.
   */
  private async remoteInsideClone(
    root: string,
    settings: [string, string][],
  ): Promise<string | null> {
    const remotes = settings.filter(([name]) => /^remote\..+\.(url|pushurl)$/.test(name));
    if (remotes.length === 0) return null;
    const dirs = [root];
    for (const flag of ["--absolute-git-dir", "--git-common-dir"]) {
      const r = await this.git.run(root, ["rev-parse", flag]);
      if (r.code !== 0) throw failure("rev-parse", r);
      dirs.push(
        await realPathOrNull(resolve(root, r.stdout.trim())) ?? resolve(root, r.stdout.trim()),
      );
    }
    for (const [name, url] of remotes) {
      const path = localRemotePath(url);
      if (path !== null && leadsInto(await realPathOfPath(resolve(root, path)), dirs)) return name;
    }
    return null;
  }

  /** BR-132, BR-135: the configuration is checked again before every call to the remote. */
  private async checkedRemote(branchRef?: string): Promise<{ remote: string; ref: string }> {
    const unsafe = await this.unsafeLocalSetting(await this.root());
    if (unsafe !== null) throw new WorkingCopyFailure(`unsafe configuration: ${unsafe}`);
    return await this.upstream(branchRef);
  }

  async listDocuments(): Promise<Uint8Array[]> {
    const r = await this.git.runBytes(await this.root(), ["ls-files", "-z"]);
    if (r.code !== 0) throw failure("ls-files", { ...r, stdout: "" });
    const paths: Uint8Array[] = [];
    let start = 0;
    for (let i = 0; i < r.stdout.length; i++) {
      if (r.stdout[i] !== 0) continue;
      if (i > start) paths.push(r.stdout.slice(start, i));
      start = i + 1;
    }
    return paths;
  }

  async resolveDocument(path: string): Promise<"found" | "not-found"> {
    return (await this.resolve(path)) === null ? "not-found" : "found";
  }

  async readDocument(path: string, maxBytes: number): Promise<DocumentFile> {
    const resolved = await this.resolve(path);
    if (resolved === null) return { kind: "not-found" };
    if (resolved.size > maxBytes) return { kind: "too-large" };
    try {
      return { kind: "found", bytes: await Deno.readFile(resolved.real) };
    } catch {
      return { kind: "not-found" };
    }
  }

  async readImage(path: string, maxBytes: number): Promise<DocumentFile> {
    const resolved = await this.resolve(path, isImageName);
    if (resolved === null) return { kind: "not-found" };
    return await readRegularFile(resolved.real, maxBytes);
  }

  async resolveImage(path: string): Promise<"found" | "not-found"> {
    return (await this.resolve(path, isImageName)) === null ? "not-found" : "found";
  }

  async isVisible(path: string): Promise<boolean> {
    // D-R2-9: tracked, or untracked and not ignored. `--literal-pathspecs` keeps `*` literal.
    const r = await this.git.run(await this.root(), [
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      path,
    ]);
    if (r.code !== 0) throw failure("ls-files", { ...r, stdout: "" });
    return r.stdout.split("\0").includes(path);
  }

  async documentStatus(path: string): Promise<DocumentStatus> {
    // A document that is gone, for example deleted by a fast-forward, is not tracked any more.
    const doc = await this.resolve(path);
    if (doc === null) return "untracked";
    const tracked = await this.git.run(doc.root, [
      "ls-files",
      "--error-unmatch",
      "--",
      doc.relative,
    ]);
    if (tracked.code !== 0) return "untracked";
    const diff = await this.git.run(doc.root, ["diff", "--quiet", "HEAD", "--", doc.relative]);
    if (diff.code > 1) throw failure("diff", diff);
    return diff.code === 0 ? "clean" : "modified";
  }

  /** SUC-13 `mergedWith`: no fetch; the remote-tracking branch as the last fetch left it. */
  async upstreamTip(): Promise<string | null> {
    const root = await this.root();
    const r = await this.git.run(root, [
      "rev-parse",
      "--verify",
      "--quiet",
      "@{upstream}^{commit}",
    ]);
    return r.code === 0 ? r.stdout.trim() : null;
  }

  /**
   * BR-54: tracked, and both the working-tree file and its index entry equal `HEAD`. A path that is
   * or passes through a symbolic link counts as untracked: its draft would change another file.
   */
  async headState(path: string): Promise<HeadState> {
    const doc = await this.unlinked(
      path,
      (name) => hasDocumentExtension(name) || extensionType(name) !== null,
    );
    if (doc === null) return "untracked";
    const tracked = await this.git.run(doc.root, [
      "ls-files",
      "--error-unmatch",
      "--",
      doc.relative,
    ]);
    if (tracked.code !== 0) return "untracked";
    // `git diff` trusts an index entry marked assume-unchanged (tag in lower case) or skip-worktree
    // (tag `S`) and does not look at the file, so a change the developer hid that way stays unseen.
    const tags = await this.git.run(doc.root, ["ls-files", "-v", "-z", "--", doc.relative]);
    if (tags.code !== 0) throw failure("ls-files", { ...tags, stdout: "" });
    if (tags.stdout.split("\0").some((line) => /^([a-z]|S) /.test(line))) return "modified";
    for (const args of [["HEAD"], ["--cached", "HEAD"]]) {
      const diff = await this.git.run(doc.root, [
        "diff",
        "--quiet",
        "--no-ext-diff",
        "--no-textconv",
        ...args,
        "--",
        doc.relative,
      ]);
      if (diff.code > 1) throw failure("diff", diff);
      if (diff.code === 1) return "modified";
    }
    return "clean";
  }

  /**
   * SUC-13 write: new files first, each with exclusive creation; then the document by temporary
   * file and rename, only if it still holds `before`. Index, `HEAD` and remote stay untouched.
   */
  async writeDraft(
    path: string,
    before: Uint8Array,
    after: Uint8Array,
    files: readonly NewFile[],
  ): Promise<"written" | "changed"> {
    const doc = await this.resolveOrFail(path);
    const created: string[] = [];
    const undo = async () => {
      for (const p of created.reverse()) await Deno.remove(p).catch(() => {});
    };
    try {
      for (const f of files) {
        const paths = await createNewFile(doc.root, f);
        if (paths === null) throw new WorkingCopyFailure("a new file could not be created");
        created.push(...paths);
      }
      if (!equalBytes(await Deno.readFile(doc.real), before)) {
        await undo();
        return "changed";
      }
      await writeAtomically(doc.real, after);
      return "written";
    } catch (e) {
      await undo();
      throw e;
    }
  }

  async headBytes(path: string): Promise<Uint8Array | null> {
    const doc = await this.resolveOrFail(path);
    const exists = await this.git.run(doc.root, ["cat-file", "-e", `HEAD:${doc.relative}`]);
    if (exists.code !== 0) return null;
    const r = await this.git.runBytes(doc.root, ["cat-file", "--filters", `HEAD:${doc.relative}`]);
    if (r.code !== 0) {
      throw failure("cat-file", { ...r, stdout: "" });
    }
    return r.stdout;
  }

  async restoreDocument(
    path: string,
    expected: Uint8Array,
    bytes: Uint8Array,
  ): Promise<"written" | "changed"> {
    const doc = await this.unlinked(path, hasDocumentExtension);
    if (doc === null) return "changed";
    const stillExpected = async () => equalBytes(await Deno.readFile(doc.real), expected);
    return await writeAtomically(doc.real, bytes, stillExpected) ? "written" : "changed";
  }

  async removePicture(path: string, expected: Uint8Array): Promise<"removed" | "changed"> {
    const picture = await this.unlinked(path, isImageName);
    if (picture === null || !equalBytes(await Deno.readFile(picture.real), expected)) {
      return "changed";
    }
    await Deno.remove(picture.real);
    return "removed";
  }

  async hasUnsharedCommits(): Promise<boolean> {
    return (await this.count("@{upstream}..HEAD")) > 0;
  }

  async fetch(): Promise<FetchResult> {
    return await this.fetchRemote();
  }

  /** Fetches the remote of `branchRef`'s upstream, or of the checked-out branch's. */
  private async fetchRemote(branchRef?: string): Promise<FetchResult> {
    const { remote } = await this.checkedRemote(branchRef);
    const r = await this.git.run(
      await this.root(),
      [...this.stallLimit(), "fetch", "--quiet", "--no-recurse-submodules", "--", remote],
      this.networkTimeoutMs,
    );
    if (r.code === 0) return "fetched";
    this.log(`fetch failed: ${describe(r)}`);
    return "unreachable";
  }

  async incoming(path: string): Promise<Incoming> {
    const doc = await this.resolveOrFail(path);
    const commits = await this.count("HEAD..@{upstream}");
    if (commits === 0) return { commits, touchesDocument: false };
    const touching = await this.git.run(doc.root, [
      "rev-list",
      "-1",
      "HEAD..@{upstream}",
      "--",
      doc.relative,
    ]);
    if (touching.code !== 0) throw failure("rev-list", touching);
    return { commits, touchesDocument: touching.stdout.trim() !== "" };
  }

  async fastForward(): Promise<boolean> {
    const r = await this.git.run(await this.root(), [
      "merge",
      "--ff-only",
      "--quiet",
      "@{upstream}",
    ]);
    if (r.code !== 0) this.log(`fast-forward failed: ${describe(r)}`);
    return r.code === 0;
  }

  async snapshot(): Promise<Snapshot> {
    const r = await this.git.run(await this.root(), ["rev-parse", "--verify", "HEAD"]);
    if (r.code !== 0) throw failure("rev-parse", r);
    return { head: r.stdout.trim() };
  }

  async checkNewPath(path: string): Promise<NewPathState> {
    const root = await this.root();
    const key = comparisonKey(path);
    const segments = path.split("/");
    const folders = segments.slice(0, -1).map((_, i) => segments.slice(0, i + 1).join("/"));
    const folderKeys = folders.map(comparisonKey);
    const tracked = new Set<string>();
    // Every index entry, and every working-tree entry along the path, by comparison key (VR-24).
    const entries: { path: string; folder: boolean }[] = [];
    for (const raw of await this.listDocuments()) {
      const entry = new TextDecoder().decode(raw);
      entries.push({ path: entry, folder: false });
      const parts = entry.split("/");
      for (let i = 1; i < parts.length; i++) {
        const prefix = parts.slice(0, i).join("/");
        tracked.add(prefix);
        entries.push({ path: prefix, folder: true });
      }
    }
    for (const folder of ["", ...folders]) {
      const dir = folder === "" ? root : `${root}/${folder}`;
      const info = await Deno.lstat(dir).catch(() => null);
      if (info === null || !info.isDirectory) break;
      for await (const e of Deno.readDir(dir)) {
        entries.push({
          path: folder === "" ? e.name : `${folder}/${e.name}`,
          // A link is judged below by where it leads, as a folder that is not where it says.
          folder: e.isDirectory || e.isSymlink,
        });
      }
    }
    // The path itself, as a file or a folder (index folders are entries too), comes first: a
    // taken name is renamed by the editor (BR-38).
    const same = entries.find((e) => comparisonKey(e.path) === key);
    if (same !== undefined) return { kind: "taken", existing: same.path };
    for (const e of entries) {
      const k = comparisonKey(e.path);
      // A file where one of its folders goes.
      const at = folderKeys.indexOf(k);
      if (at < 0) continue;
      if (!e.folder) return { kind: "taken", existing: e.path };
      // A folder that Windows and macOS would merge with ours, spelled otherwise.
      if (e.path !== folders[at]) return { kind: "refused", reason: "folder" };
    }
    if (newFilePathProblem(path, (f) => tracked.has(f)) !== null) {
      return { kind: "refused", reason: "folder" };
    }
    // No link, junction or alias among the folders: the deepest existing one is where it says.
    for (const folder of [...folders].reverse()) {
      const real = await realPathOrNull(`${root}/${folder}`);
      if (real === null) continue;
      if (real !== `${root}/${folder}`) return { kind: "refused", reason: "folder" };
      break;
    }
    const input = new TextEncoder().encode(`${path}\0`);
    const ignored = await this.git.run(root, ["check-ignore", "--stdin", "-z"], undefined, {
      input,
      literalPathspecs: false,
    });
    if (ignored.code === 0) return { kind: "refused", reason: "ignored" };
    if (ignored.code !== 1) throw failure("check-ignore", ignored);
    const values = await this.attributes(root, path);
    if (values.get("filter") === "lfs") return { kind: "lfs" };
    for (const [name, value] of values) {
      if (value !== "unspecified" && !(name === "text" && value === "unset")) {
        return { kind: "refused", reason: "attributes" };
      }
    }
    return { kind: "free" };
  }

  /** The attributes that change a file's bytes on checkout, as `check-attr` gives them for `path`. */
  private async attributes(root: string, path: string): Promise<Map<string, string>> {
    const attr = await this.git.run(
      root,
      ["check-attr", "--stdin", "-z", "filter", "text", "eol", "ident", "working-tree-encoding"],
      undefined,
      { input: new TextEncoder().encode(`${path}\0`) },
    );
    if (attr.code !== 0) throw failure("check-attr", attr);
    const fields = attr.stdout.split("\0");
    const values = new Map<string, string>();
    for (let i = 0; i + 2 < fields.length; i += 3) values.set(fields[i + 1], fields[i + 2]);
    return values;
  }

  async prepareCommit(
    base: string,
    changes: readonly Change[],
    message: string,
  ): Promise<PrepareResult> {
    const root = await this.root();
    // SEC-09: each document again, right before building the commit.
    const documents: { relative: string; bytes: Uint8Array }[] = [];
    for (const c of changes) {
      if (c.kind !== "document") continue;
      const doc = await this.resolve(c.path);
      if (doc === null) return { kind: "not-found" };
      documents.push({ relative: doc.relative, bytes: c.bytes });
    }
    const files = changes.filter((c) => c.kind === "new-file");
    // ADR-012: a temporary index in a private folder; the working tree and its index stay as they are.
    const folder = await Deno.makeTempDir({ prefix: "aw-save-" });
    const indexFile = `${folder}/index`;
    const run = (args: string[], input?: Uint8Array) =>
      this.git.run(root, args, undefined, { indexFile, input });
    try {
      const read = await run(["read-tree", base]);
      if (read.code !== 0) throw failure("read-tree", read);
      for (const doc of documents) {
        const stored = await this.storeDocument(root, run, doc.relative, doc.bytes);
        if (stored !== null) return stored;
      }
      const taken = await this.addNewFiles(run, files);
      if (taken !== null) return { kind: "taken", path: taken };
      const tree = await run(["write-tree"]);
      if (tree.code !== 0) throw failure("write-tree", tree);
      return await this.commitTree(root, tree.stdout.trim(), base, message);
    } finally {
      await Deno.remove(folder, { recursive: true }).catch(() => {});
    }
  }

  /** A document into the temporary index with the attributes of its path; null when stored. */
  private async storeDocument(
    root: string,
    run: (args: string[], input?: Uint8Array) => Promise<GitResult>,
    relative: string,
    bytes: Uint8Array,
  ): Promise<PrepareResult | null> {
    const entry = await run(["ls-files", "--stage", "-z", "--", relative]);
    if (entry.code !== 0) throw failure("ls-files", entry);
    const mode = /^(\d{6}) /.exec(entry.stdout)?.[1];
    // The base commit no longer has the document, for example after a developer removed it.
    if (mode === undefined) return { kind: "not-found" };
    // The attributes Git applies to the path, as `git add` would (S-03).
    const blob = await run(["hash-object", "-w", `--path=${relative}`, "--stdin"], bytes);
    if (blob.code !== 0) {
      // #87: a conversion of the path that the text cannot pass, such as an encoding.
      const plain = await run(["hash-object", "--no-filters", "--stdin"], bytes);
      if (plain.code === 0) return { kind: "filtered" };
      throw failure("hash-object", blob);
    }
    // #87, T-013: the stored text is the sent text; only line ends may be normalized (REQ-130).
    const stored = await this.git.runBytes(root, ["cat-file", "blob", blob.stdout.trim()]);
    if (stored.code !== 0) throw failure("cat-file", { ...stored, stdout: "" });
    if (!storedAsSent(stored.stdout, bytes)) return { kind: "filtered" };
    const update = await run([
      "update-index",
      "--cacheinfo",
      `${mode},${blob.stdout.trim()},${relative}`,
    ]);
    if (update.code !== 0) throw failure("update-index", update);
    return null;
  }

  /**
   * SUC-11: the new files into the temporary index, without filters, never replacing an entry.
   * The path of the first one whose path or folder the branch's tree already holds, else null.
   */
  private async addNewFiles(
    run: (args: string[], input?: Uint8Array) => Promise<GitResult>,
    files: readonly NewFile[],
  ): Promise<string | null> {
    if (files.length === 0) return null;
    const listed = await run(["ls-files", "-z"]);
    if (listed.code !== 0) throw failure("ls-files", listed);
    // VR-24: by comparison key, so a name that differs only in case or form is taken too.
    const present = listed.stdout.split("\0").filter(Boolean).map(comparisonKey);
    for (const f of files) {
      if (takenBy(present, f.path)) return f.path;
      const blob = await run(["hash-object", "-w", "--no-filters", "--stdin"], f.bytes);
      if (blob.code !== 0) throw failure("hash-object", blob);
      const add = await run([
        "update-index",
        "--add",
        "--cacheinfo",
        `100644,${blob.stdout.trim()},${f.path}`,
      ]);
      if (add.code !== 0) throw failure("update-index", add);
      present.push(comparisonKey(f.path));
    }
    return null;
  }

  /** REQ-130: identity, message encoding and signing as `git commit` would use them. */
  private async commitTree(
    root: string,
    tree: string,
    parent: string,
    message: string,
  ): Promise<PrepareResult> {
    const sign = await this.git.run(root, ["config", "--type=bool", "--get", "commit.gpgSign"]);
    const signed = sign.code === 0 && sign.stdout.trim() === "true";
    // VR-25: the message through standard input, never as a command-line argument.
    const r = await this.git.run(
      root,
      ["commit-tree", tree, "-p", parent, ...(signed ? ["-S"] : []), "-F", "-"],
      undefined,
      // BR-68: one line end at the end, as `git commit` and `-m` leave it.
      { input: new TextEncoder().encode(`${message}\n`) },
    );
    if (r.code === 0) return { kind: "prepared", commit: r.stdout.trim(), parent };
    if (/tell me who you are|empty ident|unable to auto-detect|identity unknown/i.test(r.stderr)) {
      return { kind: "no-identity" };
    }
    if (signed) {
      this.log(`signing failed: ${describe(r)}`);
      return { kind: "signing-failed" };
    }
    throw failure("commit-tree", r);
  }

  async push(commit: string, target: PushTarget): Promise<PushResult> {
    const { remote, ref } = await this.checkedRemote(
      target.kind === "upstream" ? target.branch : target.from,
    );
    const refspec = target.kind === "upstream"
      ? `${commit}:${ref}`
      : `${commit}:refs/heads/${target.branch}`;
    const lease = target.kind === "upstream"
      ? []
      : [`--force-with-lease=refs/heads/${target.branch}:`];
    const r = await this.git.run(
      await this.root(),
      [
        ...this.stallLimit(),
        // BR-131: no setting of the clone widens the push.
        "-c",
        "push.pushOption=",
        "push",
        "--porcelain",
        "--no-follow-tags",
        "--no-recurse-submodules",
        "--no-signed",
        "--no-verify",
        ...lease,
        // A remote name from the clone's configuration is never read as an option.
        "--",
        remote,
        refspec,
      ],
      this.networkTimeoutMs,
    );
    if (r.code === 0) return { kind: "accepted" };
    this.log(`push failed: ${describe(r)}`);
    if (r.timedOut) return { kind: "unreachable" };
    const outcome = pushOutcome(r.stdout, r.stderr, target);
    // BR-130: the remote's own reason, as it came, with its control characters escaped.
    if (outcome.kind === "refused") this.log(`push refused: (${logged(redact(outcome.reason))})`);
    return outcome;
  }

  async adopt(
    path: string,
    commit: string,
    parent: string,
    before: Uint8Array,
    after: Uint8Array,
    files: readonly NewFile[] = [],
  ): Promise<boolean> {
    const doc = await this.resolve(path);
    if (doc === null || !equalBytes(await Deno.readFile(doc.real), before)) return false;
    // SUC-11: a new file that appeared meanwhile stops the adoption before anything moves.
    for (const f of files) {
      if (await Deno.lstat(`${doc.root}/${f.path}`).then(() => true, () => false)) {
        this.log("adopt: a new file appeared in the working tree; kept it");
        return false;
      }
    }
    const entry = await this.git.run(doc.root, ["ls-tree", "-z", commit, "--", doc.relative]);
    const found = /^(\d{6}) blob ([0-9a-f]+)\t/.exec(entry.stdout);
    if (entry.code !== 0 || found === null) throw failure("ls-tree", entry);
    // Compare and swap: the old value makes update-ref refuse if the branch moved meanwhile.
    const moved = await this.git.run(doc.root, [
      "update-ref",
      "-m",
      "save",
      "HEAD",
      commit,
      parent,
    ]);
    if (moved.code !== 0) {
      this.log(`adopt: branch moved: ${describe(moved)}`);
      return false;
    }
    // The saved bytes, not a checkout: line-ending conversion could give other bytes than the
    // editor's revision. The blob was made from exactly these bytes (prepareCommit).
    let written = false;
    try {
      // ATAM A-06: the file may have changed while the branch moved. A newer edit is never
      // overwritten; it stays as a change on top of the save, which the index takes over anyway.
      const untouched = equalBytes(await Deno.readFile(doc.real), before);
      if (untouched) {
        await writeAtomically(doc.real, after);
        written = true;
      }
      const index = await this.git.run(doc.root, [
        "update-index",
        "--cacheinfo",
        `${found[1]},${found[2]},${doc.relative}`,
      ]);
      if (index.code !== 0) throw failure("update-index", index);
      // OWASP S-01: HEAD holds the new files now, so the working tree and the index must too, also
      // when the document is not adopted; otherwise the user's next commit would delete them.
      const filesWritten = await this.writeNewFiles(doc.root, commit, files);
      if (!untouched) {
        this.log("adopt: the document changed while the branch moved; kept it");
        return false;
      }
      return filesWritten;
    } catch (e) {
      // ADR-012: the only restore left, for an adoption that failed halfway; only the bytes this
      // adoption wrote are taken back, never an edit made since.
      if (written && equalBytes(await Deno.readFile(doc.real).catch(() => null), after)) {
        await writeAtomically(doc.real, before);
      }
      const back = await this.git.run(doc.root, [
        "update-ref",
        "-m",
        "undo save",
        "HEAD",
        parent,
        commit,
      ]);
      if (back.code !== 0) throw failure("update-ref", back);
      throw e;
    }
  }

  /**
   * SUC-11 adopt: each new file from its blob with exclusive creation, never through a link and
   * never over a file, and into the index. False at the first file that cannot be created: what is
   * there stays, and `git status` shows a missing file as a staged deletion.
   */
  private async writeNewFiles(
    root: string,
    commit: string,
    files: readonly NewFile[],
  ): Promise<boolean> {
    for (const f of files) {
      if (await createNewFile(root, f) === null) {
        this.log("adopt: a new file could not be created; kept what is there");
        return false;
      }
      const entry = await this.git.run(root, ["ls-tree", "-z", commit, "--", f.path]);
      const found = /^(\d{6}) blob ([0-9a-f]+)\t/.exec(entry.stdout);
      if (entry.code !== 0 || found === null) throw failure("ls-tree", entry);
      const index = await this.git.run(root, [
        "update-index",
        "--add",
        "--cacheinfo",
        `${found[1]},${found[2]},${f.path}`,
      ]);
      if (index.code !== 0) throw failure("update-index", index);
    }
    return true;
  }

  async publishTarget(): Promise<PublishTarget | null> {
    const state = await this.gitState();
    if (state.branch === null || state.upstream === null) return null;
    const { remote } = await this.upstream();
    return remote === "." ? null : { branch: state.branch, upstream: state.upstream };
  }

  async fetchUpstream(target: PublishTarget): Promise<FetchedTip> {
    const root = await this.root();
    const ref = `refs/heads/${target.branch}`;
    const named = await this.git.run(root, [
      "for-each-ref",
      "--format=%(upstream:short)",
      ref,
    ]);
    if (named.code !== 0) throw failure("for-each-ref", named);
    if (named.stdout.trim() !== target.upstream) return { kind: "target-changed" };
    if (await this.fetchRemote(ref) === "unreachable") return { kind: "unreachable" };
    const tip = await this.git.run(root, ["rev-parse", "--verify", `${target.branch}@{upstream}`]);
    if (tip.code !== 0) throw failure("rev-parse", tip);
    return { kind: "fetched", tip: tip.stdout.trim() };
  }

  async branchNameValid(name: string): Promise<boolean> {
    // VR-26 has checked the name first: it starts with `asciidoc-editor/`, never with `-`.
    const r = await this.git.run(await this.root(), ["check-ref-format", "--branch", name]);
    return r.code === 0 && r.stdout.trim() === name;
  }

  async remoteBranchTip(branch: string, from?: string): Promise<RemoteBranchTip> {
    const { remote } = await this.checkedRemote(from);
    const ref = `refs/heads/${branch}`;
    const r = await this.git.run(
      await this.root(),
      [...this.stallLimit(), "ls-remote", "--", remote, ref],
      this.networkTimeoutMs,
    );
    if (r.code !== 0 || r.timedOut) {
      this.log(`ls-remote failed: ${describe(r)}`);
      return { kind: "unreachable" };
    }
    // `ls-remote` matches patterns at their end; only the exact ref counts.
    const line = r.stdout.split("\n").find((l) => l.split("\t")[1] === ref);
    return line === undefined ? { kind: "absent" } : { kind: "found", tip: line.split("\t")[0] };
  }

  async remoteUrl(from?: string): Promise<string | null> {
    const { remote } = await this.upstream(from);
    const root = await this.root();
    for (const key of ["pushurl", "url"]) {
      // Raw config, never `remote get-url`: that expands `insteadOf` rules (T-029).
      const r = await this.git.run(root, ["config", "--get", `remote.${remote}.${key}`]);
      if (r.code === 0 && r.stdout.trim() !== "") return r.stdout.replace(/\n$/, "");
      if (r.code !== 1) throw failure("config", r);
    }
    return null;
  }

  async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
    const r = await this.git.run(await this.root(), [
      "merge-base",
      "--is-ancestor",
      ancestor,
      descendant,
    ]);
    if (r.code === 0 || r.code === 1) return r.code === 0;
    // A commit the clone does not have is nobody's ancestor (BR-134); anything else is a failure.
    if (!(await this.isCommit(ancestor)) || !(await this.isCommit(descendant))) return false;
    throw failure("merge-base", r);
  }

  async mergeBase(a: string, b: string): Promise<string | null> {
    const r = await this.git.run(await this.root(), ["merge-base", a, b]);
    if (r.code === 0) return r.stdout.trim();
    if (r.code === 1) return null;
    if (!(await this.isCommit(a)) || !(await this.isCommit(b))) return null;
    throw failure("merge-base", r);
  }

  private async isCommit(id: string): Promise<boolean> {
    const r = await this.git.run(await this.root(), ["cat-file", "-e", `${id}^{commit}`]);
    return r.code === 0;
  }

  async blobAt(commit: string, path: string): Promise<string | null> {
    return (await this.entryAt(await this.root(), commit, path))?.blob ?? null;
  }

  async bytesAt(commit: string, path: string, maxBytes: number): Promise<DocumentFile> {
    const root = await this.root();
    const entry = await this.entryAt(root, commit, path);
    if (entry === null) return { kind: "not-found" };
    const size = await this.git.run(root, ["cat-file", "-s", entry.blob]);
    if (size.code !== 0) throw failure("cat-file", size);
    if (Number(size.stdout.trim()) > maxBytes) return { kind: "too-large" };
    const blob = await this.git.runBytes(root, ["cat-file", "blob", entry.blob]);
    if (blob.code !== 0) throw failure("cat-file", { ...blob, stdout: "" });
    return { kind: "found", bytes: new Uint8Array(blob.stdout) };
  }

  async holds(commit: string, files: readonly Change[]): Promise<Set<string>> {
    const held = new Set<string>();
    if (files.length === 0) return held;
    const root = await this.root();
    const resolved = await this.git.run(root, ["rev-parse", "--verify", "--quiet", commit]);
    // A branch without an upstream holds nothing there.
    if (resolved.code !== 0) return held;
    const blobs = new Map<string, string>();
    for (const chunk of pathChunks(files.map((f) => f.path))) {
      const r = await this.git.run(root, ["ls-tree", "-z", resolved.stdout.trim(), "--", ...chunk]);
      if (r.code !== 0) throw failure("ls-tree", r);
      for (const entry of r.stdout.split("\0")) {
        const found = /^(?:100644|100755) blob ([0-9a-f]+)\t(.*)$/s.exec(entry);
        if (found !== null) blobs.set(found[2], found[1]);
      }
    }
    const format = await this.objectFormat(root);
    for (const file of files) {
      const blob = blobs.get(file.path);
      if (blob !== undefined && blob === await blobId(format, file.bytes)) held.add(file.path);
    }
    return held;
  }

  async commitWithRevision(
    tip: string,
    path: string,
    revision: string,
    limit: SearchLimit,
  ): Promise<string | null> {
    const deadline = Date.now() + limit.ms;
    const left = () => deadline - Date.now();
    if (left() <= 0) return null;
    const root = await this.root();
    const log = await this.git.run(
      root,
      ["log", `--max-count=${limit.commits}`, "--format=%H", tip, "--", path],
      left(),
    );
    if (log.timedOut) return null;
    if (log.code !== 0) throw failure("log", log);
    const commits = log.stdout.split("\n").filter(Boolean);
    if (commits.length === 0 || left() <= 0) return null;
    const listed = await this.git.run(
      root,
      ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
      left(),
      { input: new TextEncoder().encode(commits.map((c) => `${c}:${path}\n`).join("")) },
    );
    if (listed.timedOut) return null;
    if (listed.code !== 0) throw failure("cat-file", listed);
    const blobs = listed.stdout.split("\n");
    // A filter driver runs a program for each blob: such a file is compared as stored, so it
    // rarely matches and the search falls back to the tip (UC-15 2b).
    const driver = (await this.attributes(root, path)).get("filter") ?? "unspecified";
    const asCheckout = driver === "unspecified" || driver === "unset";
    const matches = new Map<string, boolean>();
    for (const [i, commit] of commits.entries()) {
      const found = /^([0-9a-f]+) blob (\d+)$/.exec(blobs[i] ?? "");
      if (found === null || Number(found[2]) > MAX_DOCUMENT_BYTES) continue;
      let match = matches.get(found[1]);
      if (match === undefined) {
        if (left() <= 0) return null;
        const read = await this.git.runBytes(
          root,
          asCheckout
            ? ["cat-file", "--filters", `--path=${path}`, found[1]]
            : ["cat-file", "blob", found[1]],
          left(),
        );
        if (read.timedOut) return null;
        if (read.code !== 0) throw failure("cat-file", { ...read, stdout: "" });
        match = await revisionOf(new Uint8Array(read.stdout)) === revision;
        matches.set(found[1], match);
      }
      if (match) return commit;
    }
    return null;
  }

  async takenIn(commit: string, files: readonly NewFile[]): Promise<string | null> {
    if (files.length === 0) return null;
    const r = await this.git.run(await this.root(), ["ls-tree", "-r", "-z", "--name-only", commit]);
    if (r.code !== 0) throw failure("ls-tree", r);
    const present = r.stdout.split("\0").filter(Boolean).map(comparisonKey);
    return files.find((f) => takenBy(present, f.path))?.path ?? null;
  }

  /** `sha1` or `sha256`: how the clone names its objects; Git before 2.28 knows only `sha1`. */
  private async objectFormat(root: string): Promise<"sha1" | "sha256"> {
    const r = await this.git.run(root, ["rev-parse", "--show-object-format"]);
    return r.code === 0 && r.stdout.trim() === "sha256" ? "sha256" : "sha1";
  }

  /** An exact regular-file entry of `path` in `commit` (SUC-16 step 5), else null. */
  private async entryAt(
    root: string,
    commit: string,
    path: string,
  ): Promise<{ mode: string; blob: string } | null> {
    const r = await this.git.run(root, ["ls-tree", "-z", commit, "--", path]);
    if (r.code !== 0) throw failure("ls-tree", r);
    const found = /^(100644|100755) blob ([0-9a-f]+)\t([^\0]*)\0/.exec(r.stdout);
    return found !== null && found[3] === path ? { mode: found[1], blob: found[2] } : null;
  }

  async adoptPublish(
    target: string,
    head: string,
    commit: string,
    changes: readonly Change[],
  ): Promise<"adopted" | "refused"> {
    const root = await this.root();
    const ref = await this.git.run(root, ["symbolic-ref", "-q", "HEAD"]);
    if (ref.code !== 0) return "refused";
    const branch = ref.stdout.trim();
    if (branch !== `refs/heads/${target}`) {
      this.log("adopt: another branch is checked out now");
      return "refused";
    }
    const staged = await this.adoptablePaths(root, head, commit, changes);
    if (staged === null) return "refused";
    // Step 9b: compare and swap; update-ref refuses if the branch moved meanwhile.
    const moved = await this.git.run(root, ["update-ref", "-m", "publish", branch, commit, head]);
    if (moved.code !== 0) {
      this.log(`adopt: branch moved: ${describe(moved)}`);
      return "refused";
    }
    try {
      // Step 9c: the change set into the index, then the two-tree merge on index and working tree.
      await this.setIndexEntries(root, commit, staged);
      const merge = await this.git.run(root, ["read-tree", "-m", "-u", head, commit]);
      if (merge.code === 0) return "adopted";
      this.log(`adopt: the merge refused: ${describe(merge)}`);
    } catch (e) {
      this.log(`adopt: ${e instanceof Error ? e.message : String(e)}`);
    }
    // Step 9d: the branch back by compare and swap, and the staging back.
    const back = await this.git.run(root, [
      "update-ref",
      "-m",
      "undo publish",
      branch,
      head,
      commit,
    ]);
    if (back.code !== 0) throw failure("update-ref", back);
    await this.setIndexEntries(root, head, staged).catch((e) =>
      this.log(`adopt: staging not taken back: ${e instanceof Error ? e.message : String(e)}`)
    );
    return "refused";
  }

  /**
   * SUC-16 step 9a: every path that changes between `head` and `commit` is a regular file or
   * absent, not behind a link, and either unchanged against `head` (index and working tree) or,
   * for a path of the change set, holding exactly its bytes with the index unchanged. The paths of
   * the change set that hold their bytes, to be staged; null if the clone cannot take the commit.
   */
  protected async adoptablePaths(
    root: string,
    head: string,
    commit: string,
    changes: readonly Change[],
  ): Promise<string[] | null> {
    const diff = await this.git.run(root, [
      "diff",
      "--name-only",
      "-z",
      "--no-renames",
      head,
      commit,
    ]);
    if (diff.code !== 0) throw failure("diff", diff);
    const changed = diff.stdout.split("\0").filter(Boolean);
    if (changed.length === 0) return [];
    for (const path of changed) {
      if (!(await regularOrAbsent(root, path))) {
        this.log("adopt: a changed path is not a regular file");
        return null;
      }
    }
    const status = await this.git.run(root, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      // Ignored files are the developer's too (BR-120); with `all`, each file is listed.
      "--ignored=traditional",
      "--no-renames",
      "--",
      ...changed,
    ]);
    if (status.code !== 0) throw failure("status", status);
    const bytesOf = new Map(changes.map((c) => [c.path, c.bytes]));
    const staged: string[] = [];
    for (const entry of status.stdout.split("\0").filter(Boolean)) {
      const [x, path] = [entry[0], entry.slice(3)];
      const bytes = bytesOf.get(path);
      const indexUnchanged = x === " " || x === "?" || x === "!";
      const file = await Deno.readFile(`${root}/${path}`).catch(() => null);
      if (bytes === undefined || !indexUnchanged || !equalBytes(file, bytes)) {
        this.log("adopt: the developer changed a path the commit changes");
        return null;
      }
      staged.push(path);
    }
    return staged;
  }

  /** Sets the index entries of `paths` to their entries in `commit`, removing those it lacks. */
  private async setIndexEntries(root: string, commit: string, paths: readonly string[]) {
    for (const path of paths) {
      const entry = await this.entryAt(root, commit, path);
      const r = entry === null
        ? await this.git.run(root, ["update-index", "--force-remove", "--", path])
        : await this.git.run(root, [
          "update-index",
          "--add",
          "--cacheinfo",
          `${entry.mode},${entry.blob},${path}`,
        ]);
      if (r.code !== 0) throw failure("update-index", r);
    }
  }

  /**
   * Fagan F-04: a killed `git` leaves its transport helper running. An HTTP(S) helper gives up by
   * itself once the transfer stalls for the network timeout. SSH helpers follow the user's SSH settings.
   */
  private stallLimit(): string[] {
    const seconds = Math.max(1, Math.round(this.networkTimeoutMs / 1000));
    return ["-c", "http.lowSpeedLimit=1", "-c", `http.lowSpeedTime=${seconds}`];
  }

  /** The remote and remote branch of `branchRef`'s upstream, or of the checked-out branch's. */
  private async upstream(branchRef?: string): Promise<{ remote: string; ref: string }> {
    const root = await this.root();
    let local = branchRef;
    if (local === undefined) {
      const branch = await this.git.run(root, ["symbolic-ref", "-q", "HEAD"]);
      if (branch.code !== 0) throw failure("symbolic-ref", branch);
      local = branch.stdout.trim();
    } else if (!local.startsWith("refs/heads/")) local = `refs/heads/${local}`;
    const r = await this.git.run(root, [
      "for-each-ref",
      "--format=%(upstream:remotename)%00%(upstream:remoteref)",
      local,
    ]);
    const [remote, ref] = r.stdout.trim().split("\0");
    if (r.code !== 0 || !remote || !ref) throw failure("for-each-ref", r);
    return { remote, ref };
  }

  private async count(range: string): Promise<number> {
    const r = await this.git.run(await this.root(), ["rev-list", "--count", range]);
    if (r.code !== 0) throw failure("rev-list", r);
    return Number(r.stdout.trim());
  }

  private async root(): Promise<string> {
    const root = await realPathOrNull(this.project);
    if (root === null) throw new WorkingCopyFailure("project directory is gone");
    return root;
  }

  /** As `resolve`, but null when a link stands anywhere in `path`: its real path must be `path`. */
  private async unlinked(path: string, named: (name: string) => boolean): Promise<Resolved | null> {
    const resolved = await this.resolve(path, named);
    return resolved !== null && resolved.relative === path ? resolved : null;
  }

  private async resolveOrFail(path: string): Promise<Resolved> {
    const doc = await this.resolve(path);
    if (doc === null) throw new WorkingCopyFailure("document is gone");
    return doc;
  }

  /**
   * VR-04: the real path is a regular file inside the project with a document (or, for images, an
   * image) extension; VR-02 and VR-03 hold for it too (SEC-02).
   */
  private async resolve(
    path: string,
    named: (name: string) => boolean = hasDocumentExtension,
  ): Promise<Resolved | null> {
    const root = await realPathOrNull(this.project);
    const real = await realPathOrNull(`${this.project}/${path}`);
    if (root === null || real === null) return null;
    const relative = relativeInside(root, real);
    if (relative === null || !named(relative)) return null;
    if (relative.split(/[\\/]/).some(isGitSegment)) return null;
    const info = await Deno.stat(real);
    return info.isFile
      ? { root, real, relative: relative.replaceAll("\\", "/"), size: info.size }
      : null;
  }
}

/**
 * SEC-07: credentials in URLs never reach the log; output is cut to a sane length. Everything up to
 * the last `@` of a URL is hidden, because a password may contain `@` or `/` (OWASP review F-3).
 */
/** ADR-014: the outcome of a failed push from its `--porcelain` ref line (SUC-16 step 8). */
export function pushOutcome(stdout: string, stderr: string, target: PushTarget): PushResult {
  const line = stdout.split("\n").find((l) => l.startsWith("!")) ?? "";
  // The text between the status's `(` and the line's last `)`, line separators included (S-02).
  const reason = /\] \(([\s\S]*)\)\s*$/.exec(line)?.[1] ?? "";
  if (target.kind === "new-branch" && /\[rejected\].*stale info|failed to update ref/.test(line)) {
    return { kind: "taken" };
  }
  if (line.includes("[remote rejected]")) return { kind: "refused", reason };
  if (line.includes("[rejected]")) {
    return /fetch first|non-fast-forward|stale info/.test(line)
      ? { kind: "moved" }
      : { kind: "refused", reason };
  }
  if (/returned error: 403|permission to .* denied/i.test(stderr)) {
    return { kind: "refused", reason: "" };
  }
  return { kind: "unreachable" };
}

export function redact(text: string): string {
  return text.replace(/([a-z][a-z0-9+.-]*:\/\/)\S*@/gi, "$1***@").trim().slice(0, 2000);
}

/**
 * SUC-11, SUC-13: creates a new file with exclusive creation, never through a link and never over a
 * file, with the folders it needs. The paths it created, folders first, or null when a folder is a
 * file or a link, or the file exists; then nothing was created.
 */
async function createNewFile(root: string, f: NewFile): Promise<string[] | null> {
  const created: string[] = [];
  const undo = async () => {
    for (const path of created.reverse()) await Deno.remove(path).catch(() => {});
  };
  let folder = root;
  for (const part of f.path.split("/").slice(0, -1)) {
    folder = `${folder}/${part}`;
    const info = await Deno.lstat(folder).catch(() => null);
    if (info === null) {
      await Deno.mkdir(folder);
      created.push(folder);
    } else if (!info.isDirectory) return (await undo(), null); // a file or a link: never followed
  }
  let file: Deno.FsFile;
  try {
    file = await Deno.open(`${root}/${f.path}`, { createNew: true, write: true });
  } catch {
    return (await undo(), null);
  }
  created.push(`${root}/${f.path}`);
  try {
    await writeFully(file, f.bytes);
  } catch (e) {
    file.close();
    await undo();
    throw e;
  }
  file.close();
  return created;
}

/** Fagan F-06: a reader never sees a half-written document; mode bits are kept. */
/**
 * Writes `bytes` to a temporary file next to `target` and renames it over `target`. `proceed` runs
 * after the temporary file is written; if it answers false, the temporary file is removed, `target`
 * stays and the answer is false.
 */
async function writeAtomically(
  target: string,
  bytes: Uint8Array,
  proceed: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<boolean> {
  const slash = Math.max(target.lastIndexOf("/"), target.lastIndexOf("\\"));
  const temp = `${target.slice(0, slash + 1)}.aw-${crypto.randomUUID()}.tmp`;
  try {
    const mode = (await Deno.stat(target)).mode;
    await Deno.writeFile(temp, bytes, { createNew: true });
    if (mode !== null && Deno.build.os !== "windows") await Deno.chmod(temp, mode & 0o7777);
    if (!(await proceed())) {
      await Deno.remove(temp);
      return false;
    }
    await Deno.rename(temp, target);
    return true;
  } catch (e) {
    await Deno.remove(temp).catch(() => {});
    throw e;
  }
}

function equalBytes(a: Uint8Array | null, b: Uint8Array): boolean {
  return a !== null && a.length === b.length && a.every((x, i) => x === b[i]);
}

function describe(r: GitResult): string {
  // BR-130: what the remote writes reaches the log with its control characters escaped.
  return r.timedOut
    ? "timed out"
    : `exit ${r.code}: ${logged(redact(r.stderr).replace(/\n+$/, "").replaceAll("\n", " | "))}`;
}

function failure(command: string, r: GitResult): WorkingCopyFailure {
  return new WorkingCopyFailure(`git ${command} failed (${describe(r)})`);
}

/** SUC-16 step 9a: no link on the way, and a regular file or nothing at `path`. */
async function regularOrAbsent(root: string, path: string): Promise<boolean> {
  const parts = path.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const info = await Deno.lstat(`${root}/${parts.slice(0, i).join("/")}`).catch(() => null);
    if (info === null) return true;
    if (info.isSymlink) return false;
    if (i === parts.length ? !info.isFile : !info.isDirectory) return false;
  }
  return true;
}

/** BR-135: the path of a remote URL that Git reads as a local folder, or null for a network URL. */
function localRemotePath(url: string): string | null {
  if (/^file:\/\//i.test(url)) {
    // Git decodes `%XX` in a URL and ignores a host before the path (security re-check, S-01).
    const rest = percentDecoded(url.slice("file://".length));
    const slash = rest.indexOf("/");
    return slash <= 0 ? rest : rest.slice(slash);
  }
  return /:\/\//.test(url) || !isLocalPath(url) ? null : url;
}

/** `%XX` sequences as bytes, read as UTF-8; anything else, a broken sequence too, stays. */
function percentDecoded(text: string): string {
  return text.replace(/(%[0-9a-fA-F]{2})+/g, (run) => {
    const bytes = new Uint8Array(run.length / 3);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(run.slice(i * 3 + 1, i * 3 + 3), 16);
    return new TextDecoder().decode(bytes);
  });
}

/** The real path of `p`: its longest existing ancestor resolved through links, the rest appended. */
async function realPathOfPath(p: string): Promise<string> {
  const real = await realPathOrNull(p);
  if (real !== null) return real;
  const parent = dirname(p);
  return parent === p ? p : join(await realPathOfPath(parent), basename(p));
}

function leadsInto(path: string, dirs: string[]): boolean {
  return dirs.some((dir) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep));
}

async function realPathOrNull(p: string): Promise<string | null> {
  try {
    return await Deno.realPath(p);
  } catch {
    return null;
  }
}

function relativeInside(root: string, real: string): string | null {
  const prefix = root.endsWith("/") || root.endsWith("\\")
    ? root
    : root + (root.includes("\\") ? "\\" : "/");
  return real.startsWith(prefix) ? real.slice(prefix.length) : null;
}

function baseName(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** SUC-10: a real path that keeps an image extension (VR-19). */
function isImageName(name: string): boolean {
  return extensionType(name) !== null;
}

/** SUC-10: at most `maxBytes + 1` bytes of a regular file; a device or pipe is not found. */
export async function readRegularFile(real: string, maxBytes: number): Promise<DocumentFile> {
  let file: Deno.FsFile;
  try {
    file = await Deno.open(real, { read: true });
  } catch {
    return { kind: "not-found" };
  }
  try {
    // SUC-10: the opened file, not only the path checked before, must be a regular file.
    const info = await file.stat();
    if (!info.isFile) return { kind: "not-found" };
    const chunks: Uint8Array[] = [];
    let size = 0;
    const buffer = new Uint8Array(64 * 1024);
    while (size <= maxBytes) {
      const n = await file.read(buffer);
      if (n === null) break;
      chunks.push(buffer.slice(0, n));
      size += n;
    }
    if (size > maxBytes) return { kind: "too-large" };
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    return { kind: "found", bytes };
  } catch {
    return { kind: "not-found" };
  } finally {
    file.close();
  }
}

/** #87: the blob holds the sent bytes, or them with CRLF line ends normalized to LF (REQ-130). */
export function storedAsSent(stored: Uint8Array, sent: Uint8Array): boolean {
  const same = (a: Uint8Array, b: Uint8Array) =>
    a.length === b.length && a.every((x, i) => x === b[i]);
  if (same(stored, sent)) return true;
  const normalized: number[] = [];
  for (let i = 0; i < sent.length; i++) {
    if (sent[i] !== 0x0d || sent[i + 1] !== 0x0a) normalized.push(sent[i]);
  }
  return same(stored, Uint8Array.from(normalized));
}

/** The ID Git gives a blob with these bytes (`git hash-object`). */
/**
 * VR-24: whether one of the tree's entries (`present`, by comparison key) is `path` itself, lies
 * inside it as a folder, or is a file where one of its folders goes.
 */
function takenBy(present: readonly string[], path: string): boolean {
  const key = comparisonKey(path);
  const parts = key.split("/");
  const folders = new Set(parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/")));
  return present.some((p) => p === key || p.startsWith(`${key}/`) || folders.has(p));
}

async function blobId(format: "sha1" | "sha256", bytes: Uint8Array): Promise<string> {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(header.length + bytes.length);
  all.set(header);
  all.set(bytes, header.length);
  const digest = await crypto.subtle.digest(format === "sha1" ? "SHA-1" : "SHA-256", all);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Paths in groups that keep a command line short enough for Windows (32,767 characters). */
function pathChunks(paths: readonly string[]): string[][] {
  const chunks: string[][] = [];
  let chunk: string[] = [];
  let length = 0;
  for (const path of paths) {
    if (chunk.length > 0 && length + path.length > 16_000) {
      chunks.push(chunk);
      chunk = [];
      length = 0;
    }
    chunk.push(path);
    length += path.length + 3;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}
