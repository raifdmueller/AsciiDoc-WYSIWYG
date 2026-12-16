# R1 specification review, 2026-12-16: code, security, architecture

Three independent reviews of the R1 specification (`src/docs/spec/r1/`), ADR-007 to ADR-009 and spikes S-6 and S-7, on pull request #25 (commit 1f61f00).
Each reviewer used a different model than the author, in a fresh context, read-only. Each got the specification, the arc42 documentation and the R0 code, not the author's assessment.

| Review | Method | Findings | Verdict |
|---|---|---|---|
| Code | Fagan inspection against the specification and the R0 rules | F-01 to F-25 (11 major, 12 minor, 2 questions) | Sound core; data-loss paths around heading metadata, hidden blocks, the unsavable state and switching documents; the merge was saved unseen. |
| Security | OWASP Top 10, threat model T-001 to T-016, small experiments with Asciidoctor and the R0 path rules | S-01 to S-12 (5 medium, 6 low, 1 info) | No high finding; link targets, merge verification, unbounded browser work and draft loss need rules. |
| Architecture | ATAM, utility tree from arc42 1.2 and 10, extended with R2 to R6 | A-01 to A-25 (3 non-risks, 9 risks, 3 sensitivity points, 3 tradeoffs, 7 drift items) | ADR-007 to ADR-009 carry R1 and later releases; the merge lacks evidence; per-keystroke cost and section IDs are the new risks. |

## Author's verification

The author checked every finding against the specification and the code before acting on it.

* Confirmed in the code: `Session.restoreDraft` makes the draft the base (A-05, `web/src/session.ts:164`); `LocalStorageDraftStore.save` swallows every storage error (S-03, `web/src/draft-store.ts:35`); a `hashchange` with `token` reloads the page (S-08, `web/src/main.ts:14`); the view model skips hidden blocks (A-08, F-03).
* Confirmed in the specification: an anchor line matches `P-META`, so C-07 froze the style of every renamed heading (A-07, F-16); ADR-009 promised that no merged text is committed unseen while REQ-072 saved it at once (F-01, S-02); BR-26 and SUC-08 disagreed on insertions next to a change (F-08).
* Taken from the reviewers' runs with Asciidoctor.js 3.0.4 and Ruby Asciidoctor, not repeated: link targets with `_x_` or `*x*` render as `<em>` and `<strong>` inside `href` (F-04, S-10); `link:javascript:…[x]` renders as `href="javascript:…"` (S-01); `== Release {v}` gets an ID that depends on the attribute value (F-16).

No finding was rejected. Three needed a product decision (below). The rest were fixed in the specification, the ADRs and arc42, or moved into the R1 stories where they are implementation tasks.

## Product owner decisions

| Question | Decision |
|---|---|
| OQ-R1-2 (F-01, S-02): save merged text at once, or show it? | Show it; the writer saves it. The three-merge loop disappears. |
| OQ-R1-3 (A-05, F-25): merge a draft of an older revision? | Not in R1; R0 behaviour stays (M-07). R3 keeps drafts in Git. |
| OQ-R1-4 (A-06, S-06, F-21): limits | Keystroke median 50 ms, p99 200 ms at 1 MiB; paste 1 MiB and 5,000 lines; blocks over 64 KiB read-only; undo 200 steps; merge up to 2 MiB. |

## Disposition

| Finding | Severity | Disposition |
|---|---|---|
| Fagan F-01 merged text saved unseen | major | Fixed by OQ-R1-2: BR-26, REQ-072 to REQ-074, SM-02, UC-01 8a, ADR-009, auto-merge.feature |
| Fagan F-02 heading metadata lost on edit or join | major | Fixed: metadata token kept as bytes, anchor line below it (SUC-07, BR-29); joins and emptying that remove such a heading are refused (REQ-049, BR-18); self-check compares metadata; scenarios added |
| Fagan F-03 hidden blocks between editable blocks | major | Fixed: neighbours defined in BR-17; hidden blocks are anchors (SUC-07); gap typing places the paragraph before the next shown block (REQ-051); `//-` exception (BR-25, REQ-066); scenarios added |
| Fagan F-04 link targets with markup | major | Fixed: VR-12 refuses markup characters, VR-15 percent-encodes `_` and `~`, VR-14 rule 3 checks existing targets; scenarios added |
| Fagan F-05 empty headings, Enter at block start, empty blocks in the self-check | major | Fixed: BR-18, REQ-048, BR-19 and SUC-07 self-check ignore empty blocks and join same-kind lists |
| Fagan F-06 replaced R0 rules incomplete | major | Fixed: REQ-001, 002, 006, 007, 014 and M-04 in chapter 1; chapter 6 names the R0 scenarios to rewrite |
| Fagan F-07 link dialog gaps | major | Fixed: REQ-058, REQ-059, UC-04 2c, 4c, 4d, 7a, *c, AD-07, BR-22; outline rewritten |
| Fagan F-08 BR-26 against SUC-08 | major | Fixed: BR-26 uses "touched"; Myers with a tie rule (SUC-08); BR-16 names the blank run a deletion takes; scenarios added |
| Fagan F-09 unsavable state | major | Fixed: the self-check refuses the edit at once (REQ-075, M-19); the Unsavable state is gone |
| Fagan F-10 SM-02 transitions | major | Fixed: state Switching, Open disabled states, failed load, Back and Forward, immediate draft (SM-02, REQ-069, UC-06 5b to 5e, *a, AD-09) |
| Fagan F-11 merge loop, base, draft after merge | major | Fixed: loop removed by OQ-R1-2; `base` defined; draft re-keyed with the latest revision (REQ-072); dirty working copy gives no `latest` (SUC-04-R1) |
| Fagan F-12 ids after a save | minor | Fixed: re-keying after a save (SUC-07); scenario "Undo after a save" |
| Fagan F-13 split and join whitespace, heading lines | minor | Fixed: BR-16, SUC-07 lines rule, C-07 closed headings read-only, marker kept |
| Fagan F-14 BR-24 broken by other edits | minor | Fixed: BR-24, REQ-049, REQ-056, UC-03 5a, 6c; scenarios added |
| Fagan F-15 list gaps | minor | Fixed: REQ-063 to REQ-067, C-10 first item, BR-25 split markers, UC-05 1d, 3a, 5a, 8c, *a, *b; scenarios added |
| Fagan F-16 section ID derivation | minor | Fixed: VR-16, BR-29, C-07; oracle scenario; risk R-17 |
| Fagan F-17 paste gaps, scenario contradicts REQ-052 | minor | Fixed: REQ-052; REQ-054 scenario rewritten at model level |
| Fagan F-18 Gherkin coverage | minor | Partly fixed: every REQ now has a scenario. The remaining cases (formatting in headings and items, level 6 and two-line headings, atoms other than xref, M-17, keyboard-only tree, 403) are acceptance tasks of the matching R1 stories (#28 to #34, #18) |
| Fagan F-19 SUC-04-R1 against OpenAPI | minor | Fixed: `Version` schema, example version 0.2.0 |
| Fagan F-20 listing rules | minor | Fixed: SUC-06 applies VR-01 to VR-04, code point sort, tree order and filter (REQ-068) |
| Fagan F-21 alignment cost | minor | Fixed: per-block fallback above 20,000 words (SUC-07); REQ-082; risk R-16 |
| Fagan F-22 drift with ADRs | minor | Fixed: ADR-007 note, ADR-008 M-19, BR-28 names the merge |
| Fagan F-23 use cases and diagrams incomplete | minor | Fixed: AD-06 to AD-09, AD-11, AD-12, UC-04 and UC-05 extensions |
| Fagan F-24 shortcuts and unspecified keys | question | Fixed: keyboard map (chapter 7), REQ-088 |
| Fagan F-25 drafts cannot be merged | question | Decided: OQ-R1-3 |
| OWASP S-01 link targets navigable | medium | Fixed: REQ-081, T-017, scenario |
| OWASP S-02 merge saved unseen | medium | Fixed by OQ-R1-2 |
| OWASP S-03 draft loss on switching | medium | Fixed: BR-30, M-20, REQ-069, scenario; `DraftStore.save` reports failure, implemented in #34; risk R-19 |
| OWASP S-04 `latest` path rules and revision | low | Fixed: SUC-04-R1 uses the load function, revision of the same bytes; SUC-08 checks the revision |
| OWASP S-05 weak merge post-check | medium | Fixed: SUC-08 compares the whole block sequence; scenarios with duplicate paragraphs and deletions; risk R-15 |
| OWASP S-06 unbounded browser work | medium | Fixed by OQ-R1-4: REQ-082 to REQ-086, linear-time reader scenario, T-018 |
| OWASP S-07 file names in the tree | low | Fixed: BR-27 (UTF-8, C1, separators), REQ-087 (text only, `Map`), T-019, scenarios |
| OWASP S-08 path in the fragment | low | Fixed: REQ-070 encodes the path; scenario |
| OWASP S-09 paste filter | low | Fixed: REQ-052 |
| OWASP S-10 markup in link target and text | low | Fixed: VR-12, VR-13 (one line, no controls), BR-22 (one block) |
| OWASP S-11 listing cost, BR-27 not access control, M-18 | low | Fixed: SUC-06 order and one listing at a time (503 BUSY), BR-27 note, M-18 reworded |
| OWASP S-12 drafts and history | info | Accepted risk in arc42 8.2 |
| ATAM A-01 to A-03 | non-risk | Noted; the S-6 and S-7 simulations become permanent tests (arc42 8.3) |
| ATAM A-04 merge without evidence | high | Merge property test is the first task of #18; merge stays off until it is green (R-15, ADR-009) |
| ATAM A-05 drafts cannot be merged | high | Decided: OQ-R1-3; `base` defined in SUC-08 (R-19) |
| ATAM A-06 per-edit cost | high | Fixed by OQ-R1-4: QS-16, REQ-082, region-local self-check (R-16) |
| ATAM A-07 BR-29 freezes headings, ID derivation | medium | Fixed: anchor-only metadata allows level changes; VR-16 with read-only fallback; oracle test (R-17) |
| ATAM A-08 headings, `//-`, hidden blocks, undo across saves | medium | Specified in SUC-07; the corpus simulation for these cases is the first task of #29, #32 and #33 (ADR-007 note) |
| ATAM A-09 `latest` with a dirty working copy | medium | Fixed: no `latest` then (SUC-04-R1); scenario |
| ATAM A-10 storage port for R3 and R6 | medium | Port extension recorded in R-14 and arc42 5; implemented in #27 |
| ATAM A-11 hostile content | medium | Fixed: T-017 to T-019, REQ-081, REQ-087, limits |
| ATAM A-12 orphaned promises | low | Fixed: R-05, R-07, R-09 reworded; recovery after a crash is #36 (Could) |
| ATAM A-13 reader approves its own mistake | high | Oracle and writer fuzz set on every PR, definition of done of #28 (R-18) |
| ATAM A-14 merge depends on diff locality | medium | Changed-lines budget scenario (round-trip-r1.feature), QS-17 |
| ATAM A-15 Session hotspot | medium | Placement in `web/src/model/` recorded in arc42 5 |
| ATAM A-16 canonical writing against byte fidelity | tradeoff | Accepted; QS-04 reworded, arc42 8.6 |
| ATAM A-17 merge success rate | tradeoff | QS-18 with a proposed measure from the merge story |
| ATAM A-18 empty paragraphs, moves | tradeoff | Accepted earlier by the product owner (ADR-007) |
| ATAM A-19 chapter 10 lacks R1 | drift | Fixed: QS-16 to QS-23, QS-04, QS-06, QS-09 |
| ATAM A-20 chapter 5 lacks R1 | drift | Fixed in text; each story updates the Bausteinsicht model when it builds its block; checked in #35 |
| ATAM A-21 chapter 6 | drift | R1 activity diagrams linked; sequence diagrams follow with their stories |
| ATAM A-22 chapter 8 | drift | Fixed: threats, mitigations, error handling, source preservation, wording, test concept; glossary in chapter 12 |
| ATAM A-23 ADR status | drift | ADR-007 and ADR-008 amended. ADR-001 to ADR-004 and ADR-006 are still "Proposed" although R0 builds on them: question to the product owner |
| ATAM A-24 chapters 1.1, 3, 7 | drift | Fixed |
| ATAM A-25 code against spec | drift | Expected: R1 is not built yet; the stories replace the R0 guards |

## New risks in arc42 chapter 11

R-15 (merge without evidence), R-16 (per-keystroke cost), R-17 (section IDs), R-18 (reader checks its own writer), R-19 (browser storage and outdated drafts).

## Backlog

Epic #26 with stories #27 to #36, plus #18 (merge), #20 (performance, now Must) and #21 (layer boundaries). `scripts/traceability.ts` lists every R1 scenario as pending on its story.
