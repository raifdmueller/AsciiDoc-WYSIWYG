# R3 security re-check of T-028 to T-036, 2026-12-20

Acceptance story #136 asked for a re-check of the R3 threats against the built backend. A reviewer in
a fresh context, using a different model from the author, attacked a real backend on `127.0.0.1` in
Wiki and Git mode, using temporary repositories only (Git 2.43, Linux). It got the code and the
specification, not the author's assessment. I verified every finding myself before acting on it.

## Six of nine mitigations hold; T-029 and T-033 had gaps

| Threat | What was tried | Verdict |
| --- | --- | --- |
| T-028 crafted draft record | Hand-written `drafts.json`: entries through linked folders, tracked links to outside files, `../`, `/etc`, `.git/`, duplicates, a record file that is a link | Holds |
| T-029 credentials in the remote URL | 8 credential forms through hand-over and publish in both modes, `pushurl`, a global `insteadOf`; 4303 fuzzed forms of `displayRemote` | **S-3 (low)** |
| T-030 branch name, message, overwrite | 21 hostile branch names, an existing branch, option-like paths and messages | Holds |
| T-031 developer works in the clone | Stage, commit, stash, reset, link swap, branch change, developer push | Holds |
| T-032 branch or upstream changes | Rename, upstream switch, new tracking branch, detached `HEAD` | Holds |
| T-033 settings and hooks | 19 planted hooks, `core.fsmonitor`, push settings, about 25 unsafe keys, `ext::` URLs | **S-1 (medium), S-2 (low)** |
| T-034 release and deploy branches | Prefix bypasses with `..`, `./`, `heads/` | Holds as designed |
| T-035 two backends on one clone | Second start in either mode, through a link and a relative path, restart after `kill -9` | Holds |
| T-036 spoofed refusal text | Control, format and line-separator characters, a 600-character reason, a fake refusal line, markup | Holds, low residuals |

Nobody checked races between check and rename in restore and adoption, rendering in a real browser,
ssh and https remotes (the reviewer had no network) or Windows.

## Findings and dispositions

### S-1 (medium, T-033): a local remote runs the hooks of the repository it receives the push

The backend runs Git with `-c core.hooksPath=<empty folder>`. For a remote that is a local path, Git
starts `git-receive-pack` with the repository's environment cleared, `GIT_CONFIG_PARAMETERS`
included, so the receiving repository runs its own hooks. The allow-list accepts any
`remote.<name>.url`. With `remote.origin.url = .`, the receiving repository is the clone itself: a
`pre-receive` hook in its `.git/hooks` ran as the backend's user on the first publish, and in Wiki
mode on the first hand-over. This breaks BR-83 for clones that come from an untrusted source.

**Verified:** `backend/test/remote-in-clone_test.ts` failed before the fix: the clone's hook ran on
a push to a new branch, and `readiness` accepted ten forms of a remote inside the clone.

**Fixed (BR-135, new; risk R-60 in arc42 chapter 11).** A `url` or `pushurl` of a remote that is a local path leading into the
clone or its Git directory, through links too, stops the start and every later call to the remote,
naming the key. A local remote outside the clone keeps running its own hooks, as a server does.

### S-2 (low, T-033): the configuration was checked only at start

After the start, `remote.origin.receivepack` set to a script ran on the next publish. `readiness`
ran only at start and for saves and hand-overs with new files. The attack needs write access to
`.git/config` while the editor runs.

**Fixed (BR-132, extended).** Fetch, push and `ls-remote` check the configuration (VR-28 and BR-135)
first and refuse with the key's name. The tests set `uploadpack` or `receivepack` after the start
and confirm that the program never runs.

### S-3 (low, T-029): a token in the query of an unusual host name reached the note

`displayRemote` matches a URL with a scheme only when the host consists of `[a-z0-9.-]`. A host with
an underscore, a percent sign or a non-ASCII letter fell through to the pattern for `host:path`,
which kept `//`, the query and the fragment: `https://git_srv.corp/o/r.git?private_token=…` came
back whole in the hand-over answer. Credentials before `@` never leaked.

**Fixed.** A URL with `://` that the URL pattern does not match shows as "a remote". The invariant
test over credential forms now includes these hosts.

### Low residuals, filed as one backlog issue

- `remote.<name>.mirror=true` passes VR-28 but makes every publish answer `REMOTE_UNREACHABLE`
  (`--mirror can't be combined with refspecs`): a misleading message, no wider push.
- A refusal reason that echoes a URL with credentials reaches the browser unredacted; only log
  lines are redacted. The remote produced that text itself.
- Characters outside Cc, Cf, Zl and Zp survive in a reason (U+2800, U+3164, wide spaces, combining
  marks), and a quote inside the reason can imitate the end of M-41.
- The draft record stores `origin/main`, not the URL: after `git remote set-url`, drafts publish to
  the new repository. That is a developer's deliberate action.
- Deleting `serve.lock` while a backend runs lets a second backend start. That also takes a
  deliberate action in `.git`.

Disposition: Could, R3 (#180). None of them runs code or loses data.

### By design, no action

- T-028: the draft record is not authenticated. An entry whose hash matches a developer's
  uncommitted edit publishes that edit. Writing the record needs write access to `.git`, where hooks
  would do more harm.
- T-034: `asciidoc-editor/release/x` is accepted, so a pipeline glob such as `**/release/*` still
  matches it. Teams exclude the `asciidoc-editor/` prefix (D-R3-4).
