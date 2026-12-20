# R3 epic review, 2026-12-20: code, security, architecture

Three independent reviews of epic #137 "R3 Git Mode" as merged on `main` (stories #129 to #136, #151, #83; diff 894545b..8b61d59).
Each reviewer used a different model than the author, in a fresh context, read-only. Each got the code and the specification, not the author's assessment.

| Review | Method | Findings | Verdict |
|---|---|---|---|
| Code | Fagan inspection against the R3 specification | F-01 to F-06, suspicions S-01 to S-12 | Two crash windows lost a draft or locked the writer out of a file; a file hidden from Git passed as clean. |
| Security | OWASP Top 10, attacks run against a local backend on 127.0.0.1 and temporary repositories | S-01 to S-12 (3 high, 1 medium, 3 low, 5 info) | A crafted clone could still run a program: through a percent-encoded remote URL, a hook key in an allowed section, and a submodule's own configuration. |
| Architecture | ATAM, utility tree from chapters 1.2 and 10, extended to R4 to R6 | A-01 to A-12, drift D-01 to D-12 | The layers and the crash design hold. The single queue, the all-or-nothing record and the one-document save are the expensive points for later releases. |

## Author's verification

The author reproduced every fixed finding before fixing it:

- F-01, F-02, F-03, F-06: four backend tests in `backend/test/draft-recovery_test.ts`, each red for the reason the finding names (the list was empty; the file kept "New text"; the save succeeded; the answer was `INTERNAL`).
- OWASP S-01 to S-04: the reviewer's scripts, run again. The encoded URL printed "HOOK EXECUTED", `gc.recentObjectsHook` ran during the fetch, the submodule's `ext::` program ran during the fetch, and the lock overwrote a file outside the clone with `{"pid":…}`.
- OWASP S-06: a test that commits `link.adoc -> guide.adoc`; the first save of `link.adoc` succeeded.
- A-01 and code S-06: tests that fill the queue; the list waited and the publish read its body.

Each fix was reverted to show that its test needs it (mutation check): F-01 (reconcile and service test), F-02, F-03, F-06, OWASP S-01 (decoding and host), S-02 (section and name suffix), S-03 (both settings and the fetch flag together; each alone already stops the program), S-04 (file and folder), S-06, A-01, code S-06. 15 of 15 mutants were killed.

## Disposition

### Code (Fagan)

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| F-01 | medium | A save that replaces a confirmed entry with a pending one loses the earlier entry when the backend stops before the rename; the file stays modified and the writer is locked out. | Fixed: a pending entry carries the entry it replaces (`previous`, VR-27), and reconciliation puts it back (BR-96). |
| F-02 | medium | After a stop between push and adoption, the entry is dropped as published, but the file keeps the published bytes, so the developer's pull and the writer's save fail. | Fixed: reconciliation returns a published file that only the upstream holds to `HEAD` (BR-120, BR-55); a picture another draft refers to stays. |
| F-03 | medium | A file marked assume-unchanged or skip-worktree passes BR-54; the developer's change is then lost on discard or published. | Fixed: `headState` reads `git ls-files -v` and counts both marks as modified (BR-54). |
| F-04 | low to medium | An unpushed local commit on a drafted document makes the publish answer `CHANGED_BY_OTHERS`; the merge removes the developer's change. | Needs a product decision: #182, recommendation "refuse with a clear answer". Risk R-63. |
| F-05 | low | BR-99 is checked only through the disabled button; some rules appear in no test ID. | #183 for BR-99. The other rules have tests under their scenario titles; BR-96 now has its own scenario. |
| F-06 | low | A read error after the accepted push turns the publish into `INTERNAL`. | Fixed: the shared-picture check after the push keeps every published picture when it fails (BR-81). |
| S-01 | low | BR-132 is not checked again on a plain save, a discard or a restore. | #184. |
| S-02 | low | `fetch.bundleuri` and `lfs.url` pass the allow-list. | Fixed with OWASP S-02 and S-05. |
| S-03, S-04 | low | IndexedDB: a failed read is swallowed; two tabs share keys and budget. | #185. |
| S-05 | low | A re-save rewrites branch and upstream of the entry. | #184. |
| S-06 | low | `GET /drafts` and `POST /publish` wait without the queue bound; the publish reads its body first. | Fixed: both answer `503 BUSY` at once when the queue is full (BR-138). The missing body budget of the publish goes to #192. |
| S-07, S-08, S-11 | low | `mergedWith` moved by a developer's fetch; a rename window in `writeDraft`; temporary files left by a stop. | #184. |
| S-09 | low | A failed ref update on a new branch reads as a taken name. | Already #162. |
| S-10 | low | The publish dialog sorts by code units, the backend by code points. | #186. |
| S-12 | low | An invalid record is replaced by the next save. | #187, with A-02. |

### Security (OWASP)

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| S-01 | high | `file:///…/%64ocs/.git` bypassed BR-135; the clone's hook ran. | Fixed: the check decodes `%XX` and ignores the host, as Git does (BR-135). |
| S-02 | high | `gc.recentObjectsHook` passed the allow-list and ran during the fetch; 346 of 869 keys of Git 2.43 passed. | Fixed: `fetch`, `gc`, `index`, `init`, `maintenance` and `pack` are listed key by key; names ending in `hook`, `url`, `uri`, `file` or `dir` are refused in the remaining sections (VR-28). |
| S-03 | high | A submodule's own configuration ran an `ext::` program during the fetch. | Fixed: every call sets `submodule.recurse=false` and `fetch.recurseSubmodules=false`, and the fetch adds `--no-recurse-submodules` (BR-136). The broader `ext::` refusal stays #168. |
| S-04 | medium | The lock followed a symbolic link and overwrote a file elsewhere. | Fixed: a lock file or folder that is a link stops the start (BR-137). |
| S-05 | low | `fetch.bundleURI` made the fetch call a URL; `lfs.url` passed. | Fixed with S-02. |
| S-06 | low | A tracked link `link.adoc -> other.adoc` published the draft as a change to `other.adoc`. | Fixed: a path that is or passes through a link is not a clean file (BR-54). |
| S-07 | low | `remote.<n>.mirror` makes every publish fail as `REMOTE_UNREACHABLE`. | Already #180. |
| S-08 | info | `redact()` misses `user:secret@host:path`. | #192. |
| S-09 | info | All `GIT_*` variables are dropped, also hardening ones. | Chapter 8 names it and the global key to use instead. |
| S-10 | info | A hand-over writes any valid path and any number of branches. | #192. |
| S-11 | info | IndexedDB keys use the folder name. | Known, chapter 8 "Accepted risk (R1)" and A-09. |
| S-12 | info | Reconciliation can hold all draft bytes at once. | #190, risk R-62. |

### Architecture (ATAM)

| ID | Kind | Finding | Disposition |
|---|---|---|---|
| A-01 | tradeoff, risk | One queue serialises network work; the list had no busy check. | Busy check fixed (BR-138). The wait itself stays #149, #169 and #126. |
| A-02 | risk | The record is all or nothing and has no upgrade path. | #187, risk R-61. |
| A-03 | sensitivity, risk | The contract suite covers 5 of 11 port operations. | Already #181. |
| A-04 | sensitivity | Everything assumes one document per save; R4 needs more. | #188 (ADR before the R4 stories). |
| A-05, A-06 | tradeoff, risk | Publish workflow in the backend domain; duplicated lost-answer logic; large modules. | #189 (ADR-014 option F). |
| A-07 | risk | Every request reads and hashes all drafts. | #190, risk R-62. |
| A-08 | risk | The editor reads the Git connection once. | #191. |
| A-09 | risk | Unsaved changes belong to an origin. | Documented in chapters 7 and 8; no change. |
| A-10 | non-risks | One commit path, tested layer rules, crash windows, one lock, merge in the browser, unknown answers fail. | Confirmed. The review found two crash windows after all (F-01, F-02); both are now closed. |
| A-11 | sensitivity | No Windows evidence for the lock, the rename and the link test. | Already #125. |
| A-12 | risk | Chapter 10 stops at QS-31; R-48 has no recovery. | #190 for the scenarios; R-48 stays #150. |
| D-01 to D-12 | drift | Chapters 1, 4, 5, 8, 10, 11 and ADR-014 described older signatures and behaviour. | Fixed in 9b11322; chapters 5 and 8 updated again for the new reconciliation. |

## Notes

- #110 and #107 are still open although the epic lists them under #132. Neither blocks R3: #110 makes a lagging working copy an explicit state, #107 moves large pictures to another transport.
- The rule list grew by three (BR-136 to BR-138); BR-54, BR-55, BR-81, BR-96, BR-120, BR-135 and VR-27, VR-28 changed. Eleven new scenarios are in `src/docs/spec/r3/features/epic-review-r3.feature`.
