# R3 hand-over review, 2026-12-19: code, security, architecture

Three independent reviews of stories #163 "New-branch operations get their own port" and #135
"Hand over a version to a developer" (branch `claude/keen-cerf-8otyr5`, commit 739597f). Each
reviewer used a different model than the author, in a fresh context, read-only. Each got the code
and the R3 specification, not the author's assessment.

| Review       | Method                                                                                    | Findings                           | Verdict                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code         | Fagan inspection against SUC-17, UC-15, BR-51, BR-76 to BR-78, BR-123 to BR-126, D-R3-7   | F-1 to F-9, test gaps T-10 to T-13 | In Git mode a branch lacked the pictures the draft had stored, and one *Discard* then removed their only copy (F-1). No path changed an existing branch or the Wiki-mode working tree.                    |
| Security     | OWASP Top 10, attacks run against a local backend on 127.0.0.1 and temporary repositories | S-1 to S-5                         | No high or medium finding. No credential reached the `remote` field, the note or the log; path, option and slug injection failed; a taken name never overwrote a branch.                                |
| Architecture | ATAM, utility tree from chapters 1.2 and 10, extended to R6 and docToolchain              | S1 to S5, R-1 to R-5, drift D1-D6  | DTOs stay in the HTTP layer and dependencies point inward. A slow remote holds the shared save queue (S1); the parent search is a bounded heuristic (S2); six documents claimed what the code did not do. |

## Author's verification

The author reproduced every fixed finding with a failing test first, then reverted each fix to
show that its test needs it (mutation check):

- F-1: a picture stored as a draft was missing from the branch. The hand-over now adds the picture
  entries the text refers to (`HandoverDrafts.picturesFor`); a picture whose file changed is left
  out (BR-46). Mutation: 2 of 2 (125a856).
- F-2: a draft stayed when the handed-over text was newer than its file. BR-123 says "as BR-46
  allows", and BR-46 allows it while the file has the recorded bytes; SUC-17 step 8 said "the
  bytes of `content`". The rule is the contract: the draft now ends while its file has the
  recorded bytes, and SUC-17 says so. Mutation: 1 of 1 (125a856).
- F-3: a document the parent no longer held answered 500. It now goes in as a new file (UC-15 2b).
  Mutation: 1 of 1 (125a856).
- T-11 (part): a fake whose `endHandedOver` throws turned a pushed hand-over into `500 INTERNAL`.
  The real Draft Service never throws, but the port promised more than the service checked; the
  service now catches and logs. Found by the new test, which failed before the fix (125a856).
- T-10: no test proved that a `filter` driver never runs during the parent search, or that a blob
  above the document limit is skipped. Two new tests; mutations "always `--filters`" and "no size
  check": 2 of 2 (125a856).
- T-13: a full shared queue answering `BUSY` for a hand-over was untested. Mutation: 1 of 1
  (125a856).
- F-4: `refreshEditable()` ran before the Session turned read-only, so after M-07 at a publish the
  text stayed editable while the request ran. New browser test; mutation (old call order): 1 of 1
  (d24387d).
- F-5: a hand-over asked for while another request ran showed M-09 without *Keep a copy of my
  text* (BR-126). It now keeps the copy and the choices (d24387d).
- T-12 (part): `afterHandOver` dropped the new pictures before the latest version loaded; a failed
  load left the text without them. They now go only after a successful load (d24387d).
- ATAM S3, S4: refactor only. `HandoverMode` carries the drafts only in Git mode, so the mode no
  longer follows from a null argument; `InputProblem` replaces a cast from `SaveResult` (453044a).

## Dispositions

| ID       | Severity    | Finding                                                                                | Disposition                                                                                                     |
| -------- | ----------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| F-1      | medium/high | Draft pictures left out of the hand-over, then orphaned                                | Fixed (125a856); SUC-17 step 3                                                                                  |
| F-2      | medium      | Draft kept when the handed-over text was newer than the file                           | Fixed (125a856); SUC-17 step 9 now follows BR-123 and BR-46                                                     |
| F-3      | low/medium  | Document missing at the parent answered 500                                            | Fixed (125a856); SUC-17 step 7                                                                                  |
| F-4      | low         | Text editable for a moment while the hand-over runs                                    | Fixed (d24387d)                                                                                                 |
| F-5      | low         | Guard path dropped *Keep a copy*                                                       | Fixed (d24387d)                                                                                                 |
| F-6      | low         | `NAME_TAKEN`, `LFS`, `INVALID_FILE` become a retryable M-09                            | Backlog #165 (Could, R3); BR-126 needs a decision first                                                         |
| F-7      | low         | A lost answer in the browser leads to a second branch from the tip                     | Backlog #166 (Could, R3); no text is lost                                                                       |
| F-8      | low         | M-07 for unsaved changes of an older version offers no hand-over (BR-76)               | Backlog #167 (Should, R3), decided together with #83                                                            |
| F-9      | low         | Port comment of `commitWithRevision` inverted; `filtered` invited a wrong edit          | Fixed: comment corrected, variable renamed `asCheckout` (125a856)                                               |
| T-10     | medium      | No test that a filter driver never runs                                                | Fixed (125a856)                                                                                                 |
| T-11     | low/medium  | No Git-mode test with a draft picture; no test of a failing draft end                  | Fixed (125a856)                                                                                                 |
| T-12     | low         | Read-only order and failed reload after the note untested                              | Fixed (d24387d)                                                                                                 |
| T-13     | low         | Queue test did not prove `BUSY` for a full shared queue                                | Fixed (125a856)                                                                                                 |
| S-1      | low         | Nothing limits how many branches hand-overs create; `BUSY` after three names           | Accepted: localhost token of the clone's owner. Code after three names: backlog #170 (Could, R3)                |
| S-2      | info        | Branch names have no random part; a pushed branch may start CI                         | Accepted: by design (D-R3-4), a hand-over is meant to reach a developer                                               |
| S-3      | low         | `ext::` remote addresses pass the start check; safe today only by Git's default        | Backlog #168 (Should, R3)                                                                                       |
| S-4      | info        | Parent search bounded (5.19 s for 122 blobs of 9 MB)                                   | Confirms the 5 s limit; queue effect in R-54, #169                                                              |
| S-5      | info        | `displayRemote` leaks no credentials; a secret in the URL path shows                   | Accepted: inherent to naming the path; covered by R-52                                                          |
| A-S1/R-1 | medium      | Hand-over holds the shared queue through its network steps                             | New risk R-54; backlog #169 (Should, R3)                                                                        |
| A-S2/R-2 | low/medium  | Parent search misses renames and long histories                                        | New risk R-55; the fallback is safe and the note says so (M-46)                                                 |
| A-S3     | low         | Mode inferred from a null argument                                                     | Fixed (453044a)                                                                                                 |
| A-S4     | low/medium  | Cast from `SaveResult` errors to `HandoverError`                                       | Fixed (453044a)                                                                                                 |
| A-S5     | low         | The draft's base commit is trusted without checking `baseRevision`                     | Accepted: SUC-17 step 5a specifies it; the base commit is the draft's own record                                |
| A-R-3/4  | low/medium  | No quality scenario for the hand-over's worst-case duration                            | Backlog #169                                                                                                    |
| A-R-5    | medium (R6) | `commitWithRevision` and `takenIn` need a clone                                        | New risk R-56                                                                                                   |
| D1       | medium      | Port comment of `commitWithRevision` inverted                                          | Fixed (same as F-9)                                                                                             |
| D2       | low         | ADR-014 named `handOver(version)`                                                      | Fixed: `handover(path, baseRevision, content, files)`                                                           |
| D3, D4   | low/medium  | SUC-17 step order differed from the code                                               | Fixed: SUC-17 lists the steps in the code's order and says the first problem decides the answer                 |
| D5       | low         | SUC-17 error list lacked `INVALID_PATH`, `LENGTH_REQUIRED`, `INTERNAL`                 | Fixed                                                                                                           |
| D6       | low         | ADR-014 named `PushTarget` without `from`                                              | Fixed                                                                                                           |

## Notes

- The affected browser tests ran while the security reviewer's backends ran; one unrelated test
  (`open-from-tree.feature: Large projects list the first 10,000 documents`) failed once under that
  load and passed 11 of 11 alone.
- Not checked by anyone: a real global filter driver (git-lfs) during the parent search, commit
  signing during the hand-over, and races between a hand-over and a save from a second tab.
