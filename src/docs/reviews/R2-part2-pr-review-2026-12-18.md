# R2 part-2 code review, 2026-12-18: code, security, architecture

Three independent reviews of the second part of epic #67 "R2 Rich Structure" (pull request #91, branch `claude/keen-cerf-8otyr5`, stories #76 to #79, #94 to #98 and fixes #41 to #43, #46, #57, #60, #61; commit 08a25c3).
Each reviewer used a different model than the author, in a fresh context, read-only. Each got the code and the specification, not the author's assessment.

| Review | Method | Findings | Verdict |
|---|---|---|---|
| Code | Fagan inspection against the R2 specification | F-01 to F-09 (1 major, 6 minor, 2 info) | No path found that loses text, a draft, a picture or another person's change. "Keep mine" and the auto-merge failed for every changed table, code block and picture. |
| Security | OWASP Top 10, attacks run against a local backend on 127.0.0.1 and temporary repositories | S-01 to S-07 (4 low, 3 info) | No finding above low. Every path, symlink, access and upload attack was refused; T-020 to T-027 hold. |
| Architecture | ATAM, utility tree from chapters 1.2 and 10, extended to R3, R4 and R6 | A-01 to A-17 (risks, tradeoffs, sensitivity points, drift, non-risks) | The save, conflict-choice and upload design fits the Git-host shape of R3 and R6. Before R3: a port with target ref and change sets, pending files out of the Session, and the documentation caught up. |

## Author's verification

The author reproduced every fixed finding with a failing test before fixing it, then reverted each fix part by part to show that its test needs it (mutation check):

- F-01: `resolveConflicts(["ours"])` answered `shape` for a changed picture, table, code block, box and admonition paragraph, and the auto-merge failed when one side changed a code block, a table or a picture. Mutation: 5 of 5 block kinds killed (c0e00c7).
- F-03: a save with an untracked or a changed file holding the new picture's bytes answered `unchanged` or committed the document without the picture. Mutation: 2 of 2 (914e81f).
- S-01: a proxy over the Git CLI edits the document right after `update-ref`; the new picture was then missing from the working tree. Mutation: 1 of 1 (1d5c669).
- A-17: removing `e2e/context-menu_test.ts` from the CI list fails the new test (52b9e6c).

The author checked the open findings in the code before filing them: F-05 (`renamePictures` is dispatched without a check that the editor took it), F-06 (`documentPictures()` keeps the locator while the path stays the same) and S-02 (no pixel check in `document-service.ts` or `picture-loader.ts`) hold as described.

Two remarks did not hold as written:

- A-15 cites chapter 5 line 144. That line maps table rows and columns and names no block kind, which is true. The claim that needed rewording was the registry row; it now reads "names no block kind; the Session also keeps the pending picture files".
- T-025 "folder in another case": a folder `Images` is refused only when `images` exists. With no folder of that name there is nothing to collide with, so the rule holds.

One defect came from the sequential test run before the review, not from a reviewer: a paragraph with a hard line break (`+` at the end of a line), moved by a structural edit, lost its break or failed to write. It existed on `main` and surfaced when a new corpus file shifted the random seed. Fixed in 5a8ee73, mutation 2 of 2.

## Disposition

### Code (Fagan)

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| F-01 | major | `isReadOnly` treated tables, code, pictures and fences as read-only, so "Keep mine" and the auto-merge failed with `shape` for them. | Fixed in c0e00c7. |
| F-02 | minor | No test kept "mine" with a table, code block or picture. | Closed by the F-01 tests. |
| F-03 | minor | An untracked file with identical bytes counted as stored; the commit named a picture the repository did not hold. | Fixed in 914e81f; SUC-11 says "committed with identical bytes and unchanged in the working tree". |
| F-04 | minor | An upload that ends during a save inserts nothing and says nothing. | #99 (could, R2). |
| F-05 | minor | A refused rename after NAME_TAKEN saves the document with the other picture's name. | #100 (should, R2). |
| F-06 | minor | Pictures resolve against a stale `imagesdir` after Load latest or a header edit. | #101 (should, R2). |
| F-07 | minor | No test for NAME_TAKEN with an unknown path. | #102 (could, R2). |
| F-08 | info | The exclusive creation in `writeNewFiles` has no test. | #102 (could, R2). |
| F-09 | info | Adopting a merge equal to the latest version drops unreferenced pending files. | No action: they are not needed. |

### Security (OWASP)

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| S-01 | low | A hand edit between `update-ref` and the write left the new pictures out of the working tree and the index; the user's next commit would delete them. | Fixed in 1d5c669 (closes #103). |
| S-02 | low | The 40-megapixel limit is checked only on upload; the editor decodes any committed picture. | #104 (should, R2); R-41 in chapter 11. |
| S-03 | low | An untracked symbolic link to an ignored picture is served. | #105 (could, R2). |
| S-04 | low | A token holder can hold the whole body budget. | Accepted by design (REQ-128); already #88. |
| S-05 | info | A dropped request body logs a stack trace. | #106 (could, R2). |
| S-06 | info | The location check reads the first 1 MiB only; uploads are stored unchanged. | As specified (REQ-129); removing metadata is #66. |
| S-07 | info | `blob:` URLs only as `img.src`, revoked after decode, pinned by a source test. | Positive; no action. |

### Threats T-020 to T-027 (security re-check of #79)

| Threat | Result of the attacks |
|---|---|
| T-020 SVG script and token theft through `blob:` | Holds in Chromium: inline script and `onload` blocked by the page policy; served SVG carries the sandbox policy. Firefox and WebKit run the browser scenario in CI. |
| T-021 Picture from a web address | Holds: never requested; `img-src 'self' blob:`. |
| T-022 A save writes unintended files | Holds: `../`, `.git/`, absolute paths, backslash, `:` streams and symlinked folders refused. |
| T-023 Photo location published | Holds as specified (hint M-30); gap S-06. |
| T-024 Attributes or filters change bytes | Holds: 409 `LFS`, 422 `attributes`. |
| T-025 Case, Unicode, 8.3 and device names | Holds; see the folder remark above. |
| T-026 Large saves exhaust memory | Holds: the third 30 MiB request got 503; S-04 accepted. |
| T-027 Adoption overwrites a later file | Holds; the S-01 hole is closed. |

### Architecture (ATAM)

| ID | Kind | Finding | Disposition |
|---|---|---|---|
| A-01 | non-risk | Prepare, push, adopt leaves nothing to restore. | No action. |
| A-02 | sensitivity | The Working Copy port is bound to the current branch and its upstream. | #16 (must, R3): target ref in the port design for Git mode. |
| A-03 | sensitivity | One document plus new files per save. | #16 (must, R3): change sets. |
| A-04 | tradeoff | Plumbing re-implements porcelain behaviour. | Known as R-31; no new action. |
| A-05 | tradeoff | One set of Git processes per new file, inside the save queue. | Accepted; revisit if a later release allows bulk import. |
| A-06 | risk | Pictures as base64 in one body; draft and save limits in different modules. | R-42 in chapter 11; #107 (should, R3). |
| A-07 | sensitivity | The Session holds pending picture files; `session.ts` 873 lines. | TD-09 in chapter 11; #108 (should, R3). |
| A-08 | sensitivity | Each new block kind must define how its conflict grows. | R-43 in chapter 11; #109 (should, R3). |
| A-09 | risk | The turn-based merge does not carry collaboration or a rebase. | R-43 in chapter 11; #109 (should, R3). |
| A-10 | sensitivity | The page policy is the last defence against SVG. | Holds; the new favicon is served with the SVG policy too (46b1fa2). |
| A-11 | non-risk | Shared path rules and image types in `shared/`. | No action. |
| A-12 | non-risk | Toolbar, block menu and shortcut list stay outside the model. | No action. |
| A-13 | drift | ADR-010 to ADR-012 still Proposed; no ADR for choosing versions. | ADRs Accepted by the product owner (aeb5ea5); ADR-013 is #109. |
| A-14 | drift | Chapter 6 lacks choosing versions and the upload with rename; no new risks. | Fixed in aeb5ea5: two runtime scenarios from the model, R-41 to R-44 and TD-09. The limits table and a pending-files concept go to #107 and #108. |
| A-15 | drift | Chapter 5 says the Session names no kind. | Fixed in aeb5ea5, see above. |
| A-16 | risk | `adopted: false` leaves the working copy behind while the editor reports success. | R-44 in chapter 11; #110 (should, R3). |
| A-17 | risk | CI lists the browser test files by hand. | Fixed in 52b9e6c: a unit test compares the list with the e2e files that drive a browser. |

## Questions for the product owner

None open. The product owner accepted ADR-010 to ADR-012 on 2026-12-18; every other finding had one clear disposition within the epic or the backlog.
