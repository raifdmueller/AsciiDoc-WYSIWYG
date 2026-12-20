/**
 * #44, BR-132, VR-28 (T-013, T-033): which keys the working copy's own Git configuration (scopes
 * local and worktree) may hold. Git cannot be told to ignore a clone's configuration, so the backend
 * checks it; a key passes only if it is listed here. Every other key may run a program, reach
 * elsewhere or pull in more configuration, today or in a later Git version.
 */

/**
 * Sections whose keys only describe output, identity or branches. Sections that also hold a hook,
 * a URL or a file (`gc.recentObjectsHook`, `fetch.bundleURI`, `init.templateDir`) are listed key by
 * key below instead (security re-check of epic #137, S-02).
 */
export const SAFE_SECTIONS = new Set([
  "advice",
  // Git never lets an alias replace a built-in command, and the backend runs only built-ins.
  "alias",
  "author",
  "blame",
  "branch",
  "checkout",
  "color",
  "column",
  "committer",
  "feature",
  "gui",
  "i18n",
  "lfs",
  "log",
  "pull",
  "rerere",
  "status",
  "user",
]);

/**
 * Inside a safe section, a variable whose name says it runs a program, reaches elsewhere or names a
 * file to run is still refused. Git LFS, for one, keeps `lfs.extension.<name>.clean` and
 * `lfs.customtransfer.<name>.path` in a section that is otherwise harmless.
 */
export const PROGRAM_LIKE =
  /(command|cmd|program|helper|driver|textconv|clean|smudge|process|editor|pager|askpass|proxy|insteadof|path|update|pack|allow|worktree|external|hook|url|uri|file|dir)$/;

/** Single keys of sections that also hold dangerous ones; `*` is any subsection. */
export const SAFE_KEYS: Record<string, string[]> = {
  core: [
    "repositoryformatversion",
    "filemode",
    "bare",
    "logallrefupdates",
    "ignorecase",
    "precomposeunicode",
    "symlinks",
    "autocrlf",
    "eol",
    "safecrlf",
    "quotepath",
    "longpaths",
    "sparsecheckout",
    "sparsecheckoutcone",
    "untrackedcache",
    "splitindex",
    "checkstat",
    "trustctime",
    "preloadindex",
    "fscache",
    "commitgraph",
    "multipackindex",
    "abbrev",
    "commentchar",
    "commentstring",
    "hidedotfiles",
    "attributesfile",
    "excludesfile",
    // BR-83: every call sets both with `-c`, which wins over the clone's own value.
    "hookspath",
    "fsmonitor",
  ],
  extensions: ["objectformat", "worktreeconfig", "refstorage", "partialclone", "preciousobjects"],
  remote: ["pushdefault"],
  "remote.*": [
    "url",
    "pushurl",
    "fetch",
    "push",
    "tagopt",
    "prune",
    "prunetags",
    "promisor",
    "partialclonefilter",
    "mirror",
    "skipdefaultupdate",
    "skipfetchall",
  ],
  // BR-136: every call sets `submodule.recurse` and `fetch.recurseSubmodules` to false.
  submodule: ["recurse"],
  "submodule.*": ["url", "active", "branch", "fetchrecursesubmodules", "ignore", "shallow"],
  commit: ["gpgsign", "template", "cleanup", "status", "verbose"],
  tag: ["gpgsign", "sort", "forcesignannotated"],
  gpg: ["format"],
  "gpg.ssh": ["allowedsignersfile", "revocationfile"],
  merge: [
    "conflictstyle",
    "ff",
    "log",
    "renames",
    "renamelimit",
    "autostash",
    "defaulttoupstream",
    "verifysignatures",
  ],
  diff: [
    "renames",
    "algorithm",
    "mnemonicprefix",
    "noprefix",
    "context",
    "indentheuristic",
    "colormoved",
    "submodule",
  ],
  fetch: [
    "prune",
    "prunetags",
    "parallel",
    "output",
    "showforcedupdates",
    "writecommitgraph",
    "negotiationalgorithm",
    "fsckobjects",
    "unpacklimit",
  ],
  gc: [
    "auto",
    "autodetach",
    "autopacklimit",
    "packrefs",
    "pruneexpire",
    "reflogexpire",
    "reflogexpireunreachable",
    "writecommitgraph",
    "aggressivedepth",
    "aggressivewindow",
    "bigpackthreshold",
    "cruftpacks",
    "logexpiry",
    "rerereresolved",
    "rerereunresolved",
    "worktreepruneexpire",
  ],
  index: ["version", "threads", "sparse", "skiphash"],
  init: ["defaultbranch"],
  maintenance: ["auto", "strategy"],
  "maintenance.*": ["enabled", "schedule", "auto"],
  pack: [
    "threads",
    "window",
    "windowmemory",
    "depth",
    "compression",
    "deltacachesize",
    "deltacachelimit",
    "usebitmaps",
    "usesparse",
    "writebitmaphashcache",
    "packsizelimit",
    "indexversion",
  ],
  // BR-131: every push overrides these.
  push: ["default", "autosetupremote", "followtags", "gpgsign", "recursesubmodules", "pushoption"],
};

/**
 * True if a key of the working copy's own configuration may stay (VR-28). `name` is the key as
 * `git config --list --name-only` prints it: section and variable in lower case, a subsection as
 * written, which may itself contain dots.
 */
export function allowedLocalSetting(name: string): boolean {
  const first = name.indexOf(".");
  const last = name.lastIndexOf(".");
  if (first <= 0 || last === name.length - 1) return false;
  const section = name.slice(0, first).toLowerCase();
  const variable = name.slice(last + 1).toLowerCase();
  if (SAFE_SECTIONS.has(section)) return !PROGRAM_LIKE.test(variable);
  const subsection = first === last ? null : name.slice(first + 1, last);
  const group = subsection === null
    ? section
    : SAFE_KEYS[`${section}.${subsection.toLowerCase()}`] !== undefined
    ? `${section}.${subsection.toLowerCase()}`
    : `${section}.*`;
  return SAFE_KEYS[group]?.includes(variable) ?? false;
}
