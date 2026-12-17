# R2 specification review, 2026-12-17

Object: the draft R2 specification (`src/docs/spec/r2/`), ADR-010 to ADR-012, spikes S-8 to S-10, and the arc42 changes for R2 (PR #63, commit `df24a75`).

Three independent reviewers worked in parallel, each with a fresh context, a different model than the author, read-only, with the code and the documents but without the author's assessment:

| Review | Method | Findings |
|---|---|---|
| Code and specification | Fagan inspection | 14 major, 13 minor (F-01 to F-27) |
| Security | OWASP Top 10 (2021) and STRIDE, with experiments on `git` 2.43 and headless Chromium against 127.0.0.1 and temporary repositories | 1 high, 7 medium, 5 low (S-01 to S-13) |
| Architecture | ATAM, utility tree from arc42 1.2 and 10, extended by R3 to R6 | 18 findings (A-01 to A-18), 5 non-risks |

The author verified the findings before acting on them:

* **Asciidoctor.js 3.0.4:**
  * F-01: a table without `cols` in one-cell-per-line layout reads as 1 column.
  * F-02: deleting the first body row removes the implicit header (0 header rows).
  * F-12: an example inside an example with the same delimiter closes early.
  * S-9 and F-23: `|plain b|x` drops `b`, and `cols="2"` means 2 columns.
* **Git 2.43:**
  * S-04: `git checkout <commit> -- path` overwrote an untracked user file without a warning.
  * S-03: Git applies line-ending conversion to paths marked `text`; this is documented behaviour.
* **Code:**
  * F-06 and A-03: `LocalStorageDraftStore` is synchronous and `localStorage` holds about 5 MB.
  * A-04: no R2 document names `DocumentStore` or `DraftStore`.
  * REQ-040: the page policy `default-src 'self'` blocks `blob:` pictures.

All findings concern the specification. No code exists for R2 yet, so no failing test or mutation applies; the specification now requires the tests the reviewers named (browser test for SVG, name table on three platforms, property test for fences, mutation of the specifier guard).

## Decisions taken by the author instead of the product owner

The product owner asked to decide where a sensible default exists and to report the decisions afterwards.
The reviews raised five questions for the product owner; the author decided them as recommended and recorded them in chapter 1 of the specification:

| Question | Decision | Record |
|---|---|---|
| Where do unsaved uploaded pictures live (A-03, F-06, S-13)? | IndexedDB, behind a new `DraftFileStore` port; text drafts stay in `localStorage` | D-R2-6, REQ-112 |
| How large may an editable table be (A-05)? | 500 cells and 64 columns, raised only with a measured result | D-R2-14, BR-35, REQ-125 |
| Draw SVG through a canvas (S-01 option 5)? | No; vector pictures in `img`, the page policy is the control, proven by a browser test | D-R2-15 |
| Strip photo metadata (S-09)? | Warn about GPS in EXIF and XMP in R2; stripping later | D-R2-10, REQ-129, issue #66 |
| Save request for several existing files now (A-08)? | No; `files` stays new files only, R4 adds existing files | D-R2-16 |

## Fagan inspection

| ID | Finding (short) | Disposition |
|---|---|---|
| F-01 | `cells.adoc` scenario without `cols` reads as one column | Fixed: `[cols="2"]` in the scenario |
| F-02 | Deleting the first body row loses the implicit header | Fixed: BR-36 keeps the header gap; new scenario checks the header with Asciidoctor |
| F-03 | Name check before fetch lets a fast-forwarded file be overwritten | Fixed: SUC-11 checks new paths after the fast-forward and again on retry |
| F-04 | BR-42 versus failure after the push; "restored" texts | Fixed: BR-42 holds until the remote accepted; afterwards `200` with `adopted: false`; OpenAPI texts updated |
| F-05 | Undo after a save brings back a picture whose file was forgotten | Fixed: pending files stay for the open document; REQ-113, SM-03 |
| F-06 | Draft store cannot hold 20 MiB of pictures | Fixed: DraftFileStore in IndexedDB (D-R2-6, REQ-112, ports section) |
| F-07 | Conflict definition dropped the block clause; can split a box | Fixed: conflicts cover whole blocks, whole boxes, whole tables (SUC-08 in R2, BR-41) |
| F-08 | "Take theirs" loses the writer's text | Fixed: "Keep a copy of my text" in the choice dialog (REQ-117, M-24, UC-11) |
| F-09 | #60 and #61 promised, not specified | Fixed: REQ-132, REQ-133, scenarios in `fixes-r2.feature` |
| F-10 | A just-uploaded picture is not on the backend yet | Fixed: REQ-103 shows pending files from their bytes |
| F-11 | BUSY rule cannot see `files` before reading; no Content-Length | Fixed with S-02: `411` without length, atomic reservation, budget (REQ-128) |
| F-12 | Same delimiter in nested boxes | Fixed: BR-33 unique delimiter length per nesting, also on kind change; scenario |
| F-13 | Header `imagesdir` ignored for a document without pictures | Fixed: VR-23 checks the header first for location and target form |
| F-14 | Replacement table incomplete; commit message undefined | Fixed: BR-07, BR-08, REQ-031, BR-17, SUC-08, REQ-051, C-08 rows; message stays `Update <path>` |
| F-15 | Save errors without editor behaviour; 415 versus 422 | Fixed: SUC-11 error table with messages; content mismatch is `422 INVALID_FILE`; M-31, M-32 |
| F-16 | Refused pictures without display rule | Fixed: REQ-108 "Picture cannot be shown", no retry |
| F-17 | Title lines, empty description, `'` and `{}` in descriptions | Fixed: BR-39, VR-21, M-33; M-26 text corrected |
| F-18 | VR-18 not decidable | Fixed: VR-18 steps and examples; VR-24 predicate; scenario outline |
| F-19 | Emptied box loses title and ID silently | Fixed: a box with title or ID keeps its fences (BR-33, UC-07 2e); scenario |
| F-20 | Table and box limits undefined | Fixed: BR-35 limits, M-34, REQ-100; box limit 1 MiB in C-11 |
| F-21 | Footer row shifts on insert | Fixed: `footer` makes a table read-only (BR-35, VR-20); corpus has none |
| F-22 | Language on a literal block converts it | Fixed: no language for `....` (BR-40, REQ-115); scenario |
| F-23 | Mixed terms; specifier scenario cannot fail; VR-17 garbled; multi-line cells | Fixed: "locked cell" throughout; scenario starts from `\|Apple\|1`; VR-17 rewritten; BR-37 word alignment and scenario |
| F-24 | Fence blank-line exception missing | Fixed: BR-33 and replacement table |
| F-25 | Scenarios without concrete data | Fixed for cursor after insert (REQ-100), uploads (feature note), 51 conflicts, confirmation text (M-35); remaining wording is refined when the stories write their tests |
| F-26 | Coverage gaps | Partly fixed (REQ-132, REQ-133, REQ-135, C-15, SUC-12, VR-18, VR-24, REQ-128 scenarios). The rest is part of each story's definition of done: every REQ and extension of the story gets a scenario |
| F-27 | Numbers and stale items | Fixed: 438 sidebars, 433 help texts; scope row; `Header row` label removed; OpenAPI version and texts |

## OWASP review

| ID | Severity | Finding (short) | Disposition |
|---|---|---|---|
| S-01 | high | SVG defence rests on the page policy; the SVG response header does nothing for `blob:` | Fixed: REQ-127 explicit directives, COOP, header matrix test, browser test with the SVG header removed, precise source check; REQ-103 revokes `blob:` addresses and uses the backend's content type; ADR-012 and T-020 name the real control. Canvas option declined (D-R2-15) |
| S-02 | medium | Save slot checked before taken; no length; no timeouts; unbounded image queue | Fixed: SUC-11 reserve step, `411`, 64 MiB budget, 30 s idle and 120 s total, shared queue of 64 (REQ-128, SUC-10, SUC-12); T-026 |
| S-03 | medium | Git attributes change or break pictures; filters run | Fixed: `hash-object --no-filters` for pictures; `check-attr` gate refuses filter, text, eol, ident, encoding (`422` reason `attributes`); T-024; ADR-012 |
| S-04 | medium | Adopt overwrites untracked files; `--replace` deletes files | Fixed: no `--replace`, prefix check in the temporary index, exclusive creation on adopt, checkout only for the unchanged document; T-027; scenario |
| S-05 | medium | Folder segments, Windows and macOS names, comparison key | Fixed: VR-24 predicate and comparison key, 40-name table on three platforms; T-025 |
| S-06 | medium | Idempotency ignores files; "refers to it" unenforced; retry gets NAME_TAKEN | Fixed: `unchanged` only if files exist with identical bytes; identical bytes count as stored; reference rule is the editor's (BR-42) |
| S-07 | medium | `/image` serves ignored files; `/new-file` is an existence oracle | Fixed: ignored files answer `404`; reasons merged into `unavailable`; read bounded to 10 MiB + 1; no ETag or 304 (`no-store`) |
| S-08 | medium | Hostile image targets undefined | Fixed: REQ-108 defines a file reference; everything else is a placeholder without request; image `link` shown as text |
| S-09 | low | Metadata beyond GPS; parser robustness; unreachable objects | Partly fixed: REQ-129 covers EXIF and XMP GPS, bounded parser; BR-42 names unreachable objects. Further metadata and stripping: issue #66 |
| S-10 | low | Header details: COOP, cache, merge order | Fixed: REQ-127 COOP and header matrix test; `no-store`. `img-src 'self'` kept for the page's own icons |
| S-11 | low | Decoding cost of huge pixel counts; picker | Fixed: 40 megapixel limit (REQ-109); lazy loading, four at a time (REQ-103) |
| S-12 | low | Logs and signing without terminal | Fixed: REQ-130 escaped logs after validation, signing without terminal, failure answers `409` |
| S-13 | low | Temporary index hygiene; config re-check; draft pictures | Fixed: SUC-11 private temporary folder, per-call `GIT_INDEX_FILE`, config re-check per save with files; DraftFileStore deletes after save |

## ATAM review

| ID | Type | Finding (short) | Disposition |
|---|---|---|---|
| A-01 | tradeoff | Flat boxes versus nested tables | Fixed: rule stated in ADR-010 |
| A-02 | sensitivity | Stored depth and fence pairing | Fixed: depth derived, invariant check REQ-135, property test, one transaction per box command (ADR-010, R-33) |
| A-03 | risk | Pictures in a synchronous 5 MB draft store | Fixed: DraftFileStore (D-R2-6) |
| A-04 | drift | Browser ports not extended | Fixed: ports section in chapter 7; contract tests #17 and DTO test #50 pulled into R2 |
| A-05 | risk | Table limits beyond measurement; whole-table work per keystroke | Fixed: 500 cells (D-R2-14), per-row guard and self-check, one decoration plugin, CI benchmark (REQ-125, ADR-011, R-34) |
| A-06 | risk | Hotspots take every new kind | Fixed: block-kind registry in ADR-010 as the first R2 story (#49), QS-27 |
| A-07 | tradeoff | Port shape for R3 and R6 | Accepted in part: R6 seam is the browser `DocumentStore`; Working Copy keeps prepare, push, adopt with a target reference in R3; spike S-3 before R3 (ADR-012, R-36) |
| A-08 | sensitivity | `files` only new files | Decided: stays for R2, R4 adds existing files (D-R2-16) |
| A-09 | risk | Failures lie in command combinations | Fixed: stateful property test in `round-trip-r2.feature`; mutation targets named in ADR-010 and ADR-011 |
| A-10 | tradeoff | Table is one merge unit | Accepted for R2 (D-R2-13); issue #64 for per-row merge |
| A-11 | drift | Conflict unit block versus range | Fixed with F-07 |
| A-12 | drift | "recursively" versus flat | Fixed: SUC-09 wording |
| A-13 | risk | prosemirror-tables bypasses the guard | Fixed: wrapper module, exact pin, no span attributes, tests (ADR-011, R-35) |
| A-14 | risk | Many pictures; plumbing parity; dirty adopt | Fixed: lazy loading and revocation (REQ-103); signing and encoding (REQ-130); adopt only if the document is unchanged (SUC-11). Settings that affect only interactive messages (`commit.template`, `commit.cleanup`) do not apply to `-m` commits |
| A-15 | drift | arc42 chapters for R2 | Fixed: chapters 1, 3, 8 (T-024 to T-027, T-015), 10 (QS-24 to QS-28), 11 (R-33 to R-37), 12 (glossary). Chapters 5 and 6 describe what is built; each story updates them (definition of done) |
| A-16 | drift | Small inconsistencies | Fixed: ADR-011 "top level or inside a box", BR-35 size limits. The body-limit constant goes to `shared/` in the save story. ADRs stay *proposed* until the product owner accepts them |
| A-17 | sensitivity | Lexer pinned to one Asciidoctor version | Fixed: ADR-011 consequence (rerun per release, Ruby cross-check includes tables) |
| A-18 | sensitivity | Box depth and delimiter rule in one place | Implementation note for the box story |

## New backlog items

* #64: merge edits of different rows of one table (could, later).
* #65: draw SVG pictures without an SVG document in the editor's origin (could, later).
* #66: remove photo metadata on upload and warn about more kinds (could, later).

## Result

All 58 findings have a disposition. Three are fixed in part, with the rest in the stories' definition of done or a backlog item (F-25, F-26, S-09). Three are decided or accepted with a record (A-07, A-08, A-10). A-18 is an implementation note for the box story. All others are fixed in the specification, the ADRs or arc42.
New risks R-33 to R-37 are in arc42 chapter 11, and new threats T-024 to T-027 are in chapter 8.
