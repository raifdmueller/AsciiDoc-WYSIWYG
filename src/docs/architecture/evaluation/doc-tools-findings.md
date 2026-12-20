# Documentation tools: what asciidoc-linter and dacli find in this repository

The retro of PR #127 asked for a guard against AsciiDoc mistakes that render wrong. Three candidates
ran over `src/docs` (75 AsciiDoc files) on 2026-12-18. Asciidoctor's own build log won; it is now the
guard (`deno task docs`, PR #138).

## Test setup

| Item | Value |
|---|---|
| Date | 2026-12-18 |
| Asciidoctor | 2.0.23 through AsciidoctorJ 2.5.13, docToolchain 4.0.0 |
| asciidoc-linter | docToolchain/asciidoc-linter, commit `ea57b29`, `--format json` over every `src/docs/**/*.adoc` |
| dacli | docToolchain/dacli 0.4.38, commit `34beaa2`, `--docs-root src/docs` |
| Known mistakes | A wrong list number, a missing include, a table row with missing cells (VR-24 before `e064e2c`) |

## Asciidoctor's log finds all three mistakes and nothing else

| Tool | Known mistakes found | Other findings | Of those, real |
|---|---|---|---|
| Asciidoctor build log (`WARNING:`, `SEVERE:`) | 3 of 3 | 0 | – |
| asciidoc-linter | 0 of 3 | 31 | 0 |
| dacli `validate` | 1 of 3 (the missing include) | 18 | 0 |

## asciidoc-linter reads text as markup

* **IMG001 (17):** `image:` in inline code or in prose ("One 10 MiB image: 18 ms") is taken for an
  image macro; the finding asks for a file and alt text.
* **WS001 (6):** the Cockburn extension marker `*a.` at the start of a description-list term is
  taken for a list item without a space.
* **BLOCK002 (8):** asks for a blank line around a block that is attached to a list item with `+`.
  A blank line there would end the list.
* None of the three known mistakes gives a finding, the table rule TABLE001 included.

## dacli helps an agent read, but its validation is not yet a guard

* `validate` finds a missing include (`unresolved_include`, exit code 4), but neither the wrong
  list number nor the incomplete table row.
* `structure`, `search` and `section` work: 0.3 s for a search, each hit with its section path, and a
  single section can be read without the rest of the file.
* `validate` reports 13 `duplicate_path` warnings: every arc42 chapter starts with `= Title` and is
  included with `leveloffset=+1`, and dacli gives the chapter the path of the main document
  (docToolchain/dacli#291). The rejected section is dropped from every index, so the text between a
  chapter's title and its first `==` heading cannot be found by `search`.
* It reports 5 `orphaned_file` warnings for files that are included but contain only a `= Title`
  (docToolchain/dacli#300); this follows from the first fault.
* Comments with a minimal reproduction for both issues are ready; this session has no write access
  to the docToolchain organization.

## Re-test on 2026-12-19: dacli is fixed, asciidoc-linter is unchanged

| Tool | Version | Result over `src/docs` (88 files) | Decision |
|---|---|---|---|
| dacli | 0.5.0, commit `44842f9` | `validate` reports nothing. Included chapters get their own paths, and `search` finds the text under a chapter title. | Agents read the docs with it (`deno task dacli`, AGENTS.md) |
| asciidoc-linter | commit `ea57b29`, no newer commit | 34 findings, none real: IMG001 19, BLOCK002 8, WS001 6, FMT004 1 | Not used |
| Bausteinsicht | pinned build `v1.2.2-0.20261213202745-65b5d758c8e1` | The export reproduces all 10 committed diagrams byte for byte | CI checks it (`deno task architecture:check`) |

dacli on a copy of the repository:

* `search "BR-113"` gives 7 hits, each with a section path and a line; the file takes one more call,
  `section <path>`, which names the included file and its lines.
* `update` with the section's unchanged text leaves the file byte for byte the same; a changed
  sentence gives a one-line diff; a stale `--expected-hash` is refused.
* `elements --type table` lists 198 tables with their files and lines.

asciidoc-linter still reads AsciiDoc line by line without its context. FMT004 is new since the
first run: a Markdown image inside inline code. Each of the four rules reproduces in a file of three
to eight lines that Asciidoctor renders without a warning. The reproductions are filed upstream:
[IMG001](https://github.com/docToolchain/asciidoc-linter/issues/79),
[WS001](https://github.com/docToolchain/asciidoc-linter/issues/80),
[BLOCK002](https://github.com/docToolchain/asciidoc-linter/issues/81) and
[FMT004](https://github.com/docToolchain/asciidoc-linter/issues/82).

The Bausteinsicht check fails on each of three kinds of drift, tried on a copy: a changed element
title (four diagrams differ), a file the model no longer exports, and a hand edit in `generated/`.

## Re-test on 2026-12-20: asciidoc-linter finds two real defects

The four reproductions are fixed upstream (asciidoc-linter #83, commit `c15b4f5`). Over the 76
AsciiDoc files of `src/docs` the linter now reports 3 findings for 2 places, and both are real:

| File and line | Source | What Asciidoctor renders |
|---|---|---|
| `spec/r2/_03-system-use-cases.adoc:38` | `` (`image:target[attributes]`) `` | `<code><img src="target" alt="attributes"></code>`: a broken picture |
| `spec/r2/_07-supplementary.adoc:192` | `` `image:` and `image::` parses … `` | the rest of the table cell becomes the `src` of a broken picture |

Backticks only switch to monospace; macros still apply inside them. Asciidoctor's log stays silent,
because a missing image file is no warning. Both places now use a passthrough
(`` `+image:target[attributes]+` ``).

| Tool | Version | Result over `src/docs` (76 files) | Decision |
|---|---|---|---|
| asciidoc-linter | commit `c15b4f5` | 3 findings, 3 real (2 places); 0 after the fix | `deno task docs:lint` in CI, next to Asciidoctor's log |

The check fails on the old text of `_03-system-use-cases.adoc` (exit code 1) and passes on the
corrected one. It takes about 4 seconds once `uv` has built the pinned commit.
