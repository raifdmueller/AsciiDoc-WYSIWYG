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
