# R3 merge-at-publish review, 2026-12-19: code, security, architecture

Three independent reviews of story #133 "Merge drafts with remote changes before publishing" (pull request #155, branch `claude/keen-cerf-8otyr5`, commits 023d612..dbdacee).
Each reviewer used a different model than the author, in a fresh context, read-only. Each got the code and the R3 specification, not the author's assessment.

| Review | Method | Findings | Verdict |
|---|---|---|---|
| Code | Fagan inspection against UC-14 3b, SUC-13, SUC-16, BR-49, BR-70, BR-113 to BR-115 and `publish.feature` | F-01 to F-08 | Text typed while the publish merge ran was lost (F-01); the backend took `mergedWith` for a document without a draft (F-02). The base-commit handling and the rounds hold. |
| Security | OWASP Top 10, attacks run against a local backend on 127.0.0.1 and temporary repositories | S-01, S-02 | `mergedWith` never reaches a Git argument; type confusion, Wiki mode and stale tips are refused. A token holder can claim a merge it never made (S-01). |
| Architecture | ATAM, utility tree from chapters 1.2 and 10, extended to R4 and R6 | A-01 to A-08, N-01 to N-05, drift D-1, D-2 | The guard against overwriting remote changes is now asserted by the client (A-01); the merge round lives in the editor page (A-07). 22 claims checked, 2 drifted. |

## Author's verification

The author reproduced every fixed finding with a failing test first and showed by mutation that its test needs the fix:

- F-01: a test types while `mergeForPublish` runs, for a clean merge and for a conflict. Before the fix the text was editable and the keystroke vanished; the Session now keeps the text read-only through the merge (`saving`), as the R2 save does (REQ-074). Red on the old code (6876bb8).
- F-04: two publishes could run one merge round twice. *Publish* now waits for the round, as it waits for a running publish (BR-75). The browser test holds the merged save and checks that *Publish* is disabled; removing the lock turns it red (8580f2d).
- F-02, A-01, S-01: a first save with `mergedWith` from a clone that is behind made the next publish overwrite the developer's change. `mergedWith` now needs a draft entry. Red on the old code (caceb6e).

Three findings did not hold as written, or not fully:

- S-01 and A-01 ask the backend to make sure the client merged. It cannot: the merge runs in the browser (ADR-009), and the token that sends `mergedWith` can already save any text. Binding `mergedWith` to the last `CHANGED_BY_OTHERS` answer would stop no client that lies. T-037 in chapter 8 and R-51 in chapter 11 record the accepted residual risk.
- F-03 and A-04: the merge saves text the writer typed during the publish into the draft. That is the same step BR-109 takes before a publish, the text stays a local draft, and the reopened dialog asks before anything leaves the clone. No change.
- F-07 and A-05: the choice offers no hand-over yet. BR-70 stays as written; #135 adds *Hand over to a developer* to M-24 and M-07 (its acceptance criteria name BR-76), and `hand-over.feature` holds the pending scenario. The `publish.feature` scenario now proves the part #133 builds.

## Disposition

### Code (Fagan)

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| F-01 | major | Text typed while the publish merge computes is lost. | Fixed in 6876bb8. |
| F-02 | minor | The backend accepted `mergedWith` for a document without a draft. | Fixed in caceb6e; T-037. |
| F-03 | minor | The merge saves unsaved edits into the draft. | No change; see "Author's verification". |
| F-04 | minor | A second publish during a round ran two loops over one queue. | Fixed in 8580f2d. |
| F-05 | minor | A round that cannot open the next document ends without a word. | #157 (should, R3). |
| F-06 | minor | A failed merged save is handled differently from `Session.save`; a stale `mergedWith` shows M-09. | #157 (should, R3). |
| F-07 | minor | BR-70's hand-over is not offered at the choice. | #135; see "Author's verification". |
| F-08 | test gap | No tests for F-01, F-02, a cancel or failed save mid-round, or `restore` after a failed list. | F-01 and F-02 tests added; the rest with #157. |

### Security (OWASP)

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| S-01 | low to medium | A client can claim a merge with the right tip and make a publish overwrite a remote change (A04). | First saves refused (caceb6e); the rest is accepted risk T-037, R-51. |
| S-02 | info | A code comment claimed that the publish's answer named the tip; the code checks the tip of the last fetch. | Comment corrected (caceb6e). |

### Architecture (ATAM)

| ID | Kind | Finding | Disposition |
|---|---|---|---|
| A-01 | risk | Any save with the tip as `mergedWith` marks a draft as based on the latest version. | As S-01. |
| A-02 | risk | "Tip of the last fetch" is clone vocabulary in the editor port. | ADR-014 says what an R6 store checks instead (e7a5fb8). |
| A-03 | risk | A merge that took the latest version everywhere loses its entry while `HEAD` is behind, so a further edit answers M-47. | #156 (should, R3); R-50 in chapter 11. |
| A-04 | risk | The merge saves text typed during the publish. | As F-03. |
| A-05 | risk | No hand-over at the choice. | As F-07. |
| A-06 | risk | The round ends silently in two cases. | As F-05 and F-06, #157. |
| A-07 | risk | The merge round lives in `editor-app.ts`; both core files grew past 1,100 lines. | #158 (could, R3); TD-09 updated. |
| A-08 | sensitivity point | Ten documents per round scale poorly to R4's multi-file documents. | No change now; BR-115 rounds are bounded per answer. |
| D-1 | drift | SUC-13 called `mergedWith` a validated 40- or 64-digit ID; only the tip comparison checks it. | SUC-13 corrected (caceb6e). |
| D-2 | drift | BR-70 and UC-14 3b name the hand-over, which the code lacks. | As F-07. |

## Documentation verification

After the fixes the author checked 12 structural claims against the code: the three chapter 5 rows (Session, Working Copy Adapter, Draft Service), the two ADR-014 bullets, the SUC-13 input row and its *Unchanged* step, the OpenAPI description, T-037 and its mitigation, and the TD-09 line counts. Two more had drifted beyond D-1 and D-2. Chapter 5 said the Session shows "M-01 to M-13"; it now says which message the writer sees. The *Unchanged* step holds only with an entry, which the new rule now guarantees.

## New risks

R-50 (a merged draft equal to the upstream loses its entry, #156) and R-51 (a client can claim a merge, T-037) are in chapter 11.
