# R3 specification review, 2026-12-18

Object: the draft R3 specification (`src/docs/spec/r3/`), spike S-11, ADR-014 and the arc42 and PRD changes for R3, as committed in `5a81433`.

After the review, the specification merged its requirements into the rule list (chapter 4). The REQ numbers below are those of the reviewed draft: REQ-140 to REQ-163 are now BR-56 to BR-79, REQ-164 is part of BR-53, and REQ-165 to REQ-172 are BR-80 to BR-87.

Three independent reviewers worked in parallel, each with a fresh context, a different model than the author, read-only, with the code and the documents but without the author's assessment:

| Review | Method | Findings |
|---|---|---|
| Code and specification | Fagan inspection against BR, REQ, SUC, SM and the R0 to R2 code | 12 major, 11 minor, 2 info (F-01 to F-25) |
| Security | OWASP Top 10 (2021) and STRIDE, with experiments on `git` 2.43 against temporary repositories | 9 medium, 5 low (S-01 to S-14), 11 missing threats |
| Architecture | ATAM, utility tree from arc42 1.2 and 10, extended by R4 to R6 (PRD) | 18 findings (A-01 to A-18), 2 non-risks |

## The author verified the findings before acting on them

* **Code:**
  * F-01, A-14: `readiness()` in `backend/src/adapters/git-working-copy.ts` reports `no-upstream` and `unshared-commits` as not ready, and `cli/serve.ts` then exits with code 2.
  * F-02: `saveNow` in `backend/src/domain/document-service.ts` refuses a save unless the status is `clean`.
  * A-18: `shared/layer-boundaries_test.ts` lets only the HTTP handler and the API client import `shared/api.ts`.
* **Documents:**
  * A-08: ADR-006 and ADR-012 ask for spike S-3 before the R3 port freezes.
  * A-09: R-10 said "plan `/api/v2` for R3".
* **Git 2.43, by experiment:**
  * S-01: `--force-with-lease=refs/heads/x` without the trailing colon moved an existing branch; with the colon the push was refused.
  * S-02: with a branch `docs/x` on the remote, a push to `refs/heads/docs` answered `[remote rejected] (failed to update ref)`.
  * S-07: with `push.followTags=true`, a push of the branch also sent an annotated tag `v9`.
  * S-06: `git remote get-url` expanded a global `insteadOf` rule and showed `https://ghp_SECRET@…`; `git config remote.<name>.url` returned the raw URL.

All findings concern the specification. No R3 code exists yet, so no failing test or mutation applies; the specification now names the tests the reviewers asked for (planted hooks and push settings, the lease's colon, reason sanitising, the restart in Wiki mode).

## Decisions taken by the author instead of the product owner

The product owner asked to decide where a sensible default exists and to report the decisions afterwards.
The Fagan review raised three questions; the author decided them as recommended and recorded them in chapter 1 of the specification:

| Question | Decision | Record |
|---|---|---|
| A document with the developer's uncommitted or untracked change is saved for the first time (F-03) | Refuse with M-47 (`409 DOCUMENT_NOT_CLEAN`); a draft starts only from a clean, tracked file | D-R3-10, BR-54 |
| The clone cannot take a published commit over (F-04) | Return the published files to `HEAD`; the remote holds them, and `git pull` brings them back without a conflict | D-R3-11, BR-48 |
| The backend restarts in Wiki mode while drafts exist | Drafts are uncommitted changes; Save answers M-10 (BR-11); the backend logs the drafts it found | D-R3-12 |

Further decisions from the findings: two variants of the note for a developer (D-R3-13, F-18); pictures as draft entries of their own (D-R3-14, F-09, A-17); the branch prefix `asciidoc-editor/` with a defined slug and at most three retries (D-R3-4, S-02, F-20, T-034); the hand-over parent from the draft's base commit first, then a bounded search (D-R3-7, F-11, A-06).

## Dispositions

**Fixed** means changed in the specification, ADR-014 or arc42 in the commit after `5a81433`.

### Fagan inspection

| ID | Finding | Disposition |
|---|---|---|
| F-01 | The R0 start check stops on no upstream and on local commits; Git mode must start | Fixed: SUC-01-R3 per mode; replaced-rules table; UC-12 2a, 2b |
| F-02 | BR-10, BR-11, BR-12 and the clean check of `saveNow` not replaced | Fixed: replaced-rules table; BR-11 holds for the first draft (BR-54) |
| F-03 | A first draft takes the developer's uncommitted edit | Fixed: D-R3-10, BR-54, SUC-13 step 2, M-47, scenario outline |
| F-04 | A refused adoption leaves published files dirty without an owner | Fixed: D-R3-11, BR-48, SUC-16 step 9 |
| F-05 | Adoption refuses untracked new pictures; unchosen drafts block it | Fixed: SUC-16 step 9 stages the change set; dirty unchosen drafts skip the adoption |
| F-06 | `CHANGED_BY_OTHERS` lacks the base for a three-way merge | Fixed: `base` in the answer, REQ-154 |
| F-07 | The draft check and the commit read the file at different times; discard checks then restores | Fixed: SUC-16 step 3 reads once; SUC-15 checks twice; residual window as R-46 |
| F-08 | `NAME_TAKEN` at publish for a picture the draft stored itself | Fixed: SUC-13 step 5 counts an own picture with the same bytes as stored |
| F-09 | A picture belongs to the draft that wrote it; discard removes a used picture | Fixed: D-R3-14, picture entries, `PICTURE_IN_USE`, *Unused pictures* (REQ-172) |
| F-10 | After a hand-over in Git mode the editor shows the clone's file, not the latest | Fixed as decided: REQ-162 and UC-15 step 5 say so; the banner M-43 shows a clone behind |
| F-11 | A Git-mode hand-over never finds its parent | Fixed: D-R3-7, SUC-17 step 3 uses the draft's base commit |
| F-12 | Failures after an accepted push (timeout, record write) | Fixed: SUC-16 step 8 fetches after a timeout; BR-55 reconciles |
| F-13 | A crash between rename and record write | Fixed: SUC-13 records first as `pending`; BR-55 |
| F-14 | SM-04 and SM-05 incomplete | Fixed: Missing, NeedsMerge exits, reconciliation, actors; SM-05 transitions both ways |
| F-15 | An unchanged save does not take a changed-outside draft back | Fixed: SUC-13 step 4 records again with `HEAD` as base |
| F-16 | A retry finds its own picture taken | Fixed with F-08 |
| F-17 | Reloads after discard or publish lose unsaved edits | Fixed: REQ-149, REQ-156 reload only without unsaved changes |
| F-18 | The note's text is wrong after a refused publish | Fixed: D-R3-13, BR-52, two note variants |
| F-19 | `REMOTE_REFUSED` duplicates `REMOTE_REJECTED`; editor reaction to `NO_DRAFT` | Fixed: `502 REMOTE_REJECTED` with `reason`; REQ-149 reloads the list |
| F-20 | Slug and retries undefined; `BRANCH_TAKEN` can loop | Fixed: VR-26 slug, three tries, then the editor asks for a name |
| F-21 | Hand-over pictures skip the new-path check | Fixed: SUC-17 step 4 |
| F-22 | "Two Git calls" for the status is wrong; more than 100 drafts | Fixed: SUC-02-R3 wording; REQ-150 limits the dialog |
| F-23 | Weak or missing Gherkin scenarios | Fixed: tags, REQ-153 retry, the "behind" scenario, a non-empty catalogue scan, and new scenarios for busy, diverged, hand-over failure, `NOT_A_DRAFT`, missing draft, detached HEAD, restart in Wiki mode, signing failure, pictures, lost push answer, uncommitted edit |
| F-24 | The fetch moves the remote-tracking branch | Fixed: stated in SUC-16 step 4 |
| F-25 | UC-15 step reference; M-24 and M-07 action lists | Fixed: catalogue lists *Hand over to a developer* for M-24 and M-07 |

### OWASP review

| ID | Finding | Disposition |
|---|---|---|
| S-01 | A lease without the trailing colon moves an existing branch | Fixed: SUC-16 step 8, chapter 8.2; the story's unit test asserts the colon |
| S-02 | `stale info` and `failed to update ref` misread; prefix `docs` blocks `docs/…` | Fixed: both mean `BRANCH_TAKEN`; prefix `asciidoc-editor/` |
| S-03 | Draft check and blob built from different reads | Fixed with F-07 |
| S-04 | Discard and save check, then write | Fixed as far as possible: second check before the rename; residual risk R-46 |
| S-05 | Drafts not bound to a branch; base commit not an ancestor | Fixed: entries record branch and upstream, `TARGET_CHANGED`, ancestry check |
| S-06 | Credential stripping incomplete; `get-url` expands `insteadOf` | Fixed: raw `git config`, allow-list rendering (SUC-17 step 9), scenario with a token |
| S-07 | Push settings widen the push; remote `.` | Fixed: REQ-168 flags; remote `.` refused |
| S-08 | `git restore` runs hooks outside the Git adapter | Fixed: REQ-168, every call through the adapter with hooks off; SUC-15 no longer uses `git restore` |
| S-09 | Case and Unicode aliases of draft paths | Fixed: exact `ls-tree` entry, VR-24 key in VR-27 and SUC-16 |
| S-10 | The remote's reason is untrusted text | Fixed: SUC-16 step 8, REQ-170, REQ-167 escapes log lines |
| S-11 | VR-26 accepts `refs/heads/x`, `FETCH_HEAD`, `a/HEAD`; `--` not accepted | Fixed: VR-26 rewritten with prefix and reserved names |
| S-12 | `mergedWith` can skip the remote check | Fixed: only the current fetch tip |
| S-13 | Network calls hold the save queue | Backlog #126 (Could, R3) |
| S-14 | The link wording is stronger than the mechanism | No change: exclusive creation refuses a link at the last component; folder links are checked by SUC-11 |
| Missing threats | Developer Git operations, target drift, push side effects, writer-named branches, concurrent backends, remote text, repudiation | Fixed: T-031 to T-036 with mitigations, repudiation note in chapter 8.1; case aliasing under T-025, credentials under T-029 |

### ATAM review

| ID | Finding | Disposition |
|---|---|---|
| A-01 | The publish merge needs the base text | Fixed with F-06 |
| A-02 | The adopt order is inverted against ADR-012 | Fixed: SUC-16 step 9 checks, swaps, then merges, and undoes |
| A-03 | Foreign bytes in a publish | Fixed with F-03 and F-07 |
| A-04 | A kill after the push leaves records that conflict with the own commit | Fixed: BR-55 |
| A-05 | Drafts not bound to a branch; R-45 too narrow | Fixed with S-05; R-45 extended |
| A-06 | The parent search is unbounded and unspiked | Fixed: D-R3-7, 5 seconds, base commit first, blob IDs without filters |
| A-07 | `DocumentStore` carries clone concepts | Fixed: ADR-014 open tagged unions, clone-only fields optional |
| A-08 | ADR-014 silent on spike S-3 | Fixed: ADR-014 stays Proposed until S-3; scope table puts S-3 before the publish story |
| A-09 | R-10 and the duplicate error code | Fixed: R-10 closed by ADR-014; `REMOTE_REJECTED` |
| A-10 | Pugh matrix for the requests not honest | Fixed: new baseline, R4 and security criteria |
| A-11 | Pugh matrix for the port: invalid R6 criterion, option F missing | Fixed: criterion dropped, option F added, tie stated and broken by security |
| A-12 | No scored alternatives for the draft location | Fixed: matrix W, R, L; the matrix favours a draft reference, the product owner's decision is recorded with its reason; ADR-012 annotated |
| A-13 | Chapters 3, 5, 6, 7, 9 and the model lack R3 | Partly fixed: chapters 1, 3, 7, 9 now; chapters 5, 6, `model/architecture.jsonc` and the rename to *Unsaved Changes Store* follow with the stories that add the blocks (ADR-014) |
| A-14 | QS-08, QG-3, retries and SUC-01 not narrowed | Fixed: chapter 1, 8.5, 10, replaced-rules table |
| A-15 | Dependencies on #107, #108, #109, #44 and S-3 not acknowledged | Fixed: dependency table in chapter 1 of the specification |
| A-16 | No publish size limit; large conflict answers | Fixed: 100 paths and 64 MiB; at most 10 documents per answer |
| A-17 | Record not ready for R4 and R5 | Fixed: entries with `kind` (VR-27 version 2) |
| A-18 | `Mode` in `shared/api.ts` | Fixed: `shared/mode.ts` in ADR-014 |
| A-19 | Non-risk; run the S-11 scenarios on Windows and macOS | Backlog #125 (Should, R3) |
| A-20 | Non-risk: mode as start option, records under the Git directory | No change |

## Risks added to arc42 chapter 11

* R-45 extended: entries remember their branch, one backend per clone, developer Git operations that consume drafts.
* R-46 new: the window between check and rename in discard and save (accepted, low).
* R-10 closed; R-42 restated for R3.

## Checks

* `deno task traceability`: 294 scenarios tested, 4 replaced, 0 pending (R3 features are registered with the stories).
* `./dtcw4 local generateHTML` without warnings; `scripts/publish-docs.ts` finds no link that leads nowhere.
* Correction after the merge: the same build log held one Asciidoctor error, in the R2 specification (VR-24: a `|` in a regular expression split the table cell). The check had searched the log for "warn" and missed `SEVERE:`. VR-24 is fixed, and `deno task docs` now fails on both kinds of message.
