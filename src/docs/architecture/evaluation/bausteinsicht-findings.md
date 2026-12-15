# Bausteinsicht: findings from the AsciiDoc-WYSIWYG evaluation

This report collects what we found while modelling this project with [Bausteinsicht](https://github.com/docToolchain/Bausteinsicht) (see [ADR-001](../adr/ADR-001-c4-model-with-bausteinsicht.adoc)).
Each finding was filed as a GitHub issue (linked below): title, labels, then the issue body.

## Test setup

| Item | Value |
|---|---|
| Date | 2026-12-15 |
| Release tested | v1.2.1, installed with `go install github.com/docToolchain/Bausteinsicht/cmd/bausteinsicht@latest` |
| Main tested | commit `65b5d75` (2026-12-13), built with `go build ./cmd/bausteinsicht` |
| Go | 1.26.12 |
| OS | Linux x86_64 |
| docToolchain | 3.5.0 (`dtcw`) and v4 from branch `main-4.x` at `522be60` (`dtcw4`) |
| PlantUML | bundled with docToolchain 3.5.0, bundled with v4 (1.2025.2), standalone 1.2026.10 |
| Model | [`model/architecture.jsonc`](../model/architecture.jsonc): 9 elements, 8 relationships, 2 views, 1 dynamic view |

Every finding was reproduced on `main` unless marked otherwise.

## Overview

| ID | Title | Type | Severity | v1.2.1 | main |
|---|---|---|---|---|---|
| [BS-01](https://github.com/docToolchain/Bausteinsicht/issues/865) | Documentation describes unreleased features without version markers | docs, release | medium | affected | — |
| [BS-02](https://github.com/docToolchain/Bausteinsicht/issues/866) | Renaming a view does not rename its existing draw.io page | bug | medium | affected | affected |
| [BS-03](https://github.com/docToolchain/Bausteinsicht/issues/867) | Merged arrows take the label of one relationship and the line style of another | bug, design | medium | affected | affected |
| [BS-04](https://github.com/docToolchain/Bausteinsicht/issues/868) | `--output` path check blocks relative `..` paths but lets every absolute path through | bug | medium | affected | affected |
| [BS-05](https://github.com/docToolchain/Bausteinsicht/issues/869) | Lock file stays after every command and shows up as untracked in Git | docs, enhancement | low | affected | affected |
| [BS-06](https://github.com/docToolchain/Bausteinsicht/issues/870) | `asIs`/`toBe` has no example and no reference in the user manual | docs | low | affected | affected |
| [BS-07](https://github.com/docToolchain/Bausteinsicht/issues/871) | `--version` prints `dev` after `go install` | bug | low | affected | affected |
| [BS-08](https://github.com/docToolchain/Bausteinsicht/issues/872) | Generated documentation files get mode 0600 | enhancement | low | affected | affected |
| [BS-09](https://github.com/docToolchain/Bausteinsicht/issues/873) | `filestore` in a context view renders as `Container` | enhancement | low | affected | affected |
| [BS-10](https://github.com/docToolchain/Bausteinsicht/issues/874) | Sync truncates an element's description and clears its technology in the model after the element becomes a boundary | bug | high | not tested | affected |
| [BS-11](https://github.com/docToolchain/Bausteinsicht/issues/875) | Missing `<kind>_boundary` template only warns; the boundary falls back to an unstyled box | docs, enhancement | low | not tested | affected |
| DT-01 | docToolchain 3.5.0 needs Graphviz for exported C4-PlantUML (fixed in v4) | docToolchain | low | — | — |
| [DT-02](https://github.com/docToolchain/docToolchain/issues/1757) | docToolchain v4 `generateHTML` flattens the output; documents with the same file name overwrite each other | docToolchain | medium | — | — |
| [DT-03](https://github.com/docToolchain/docToolchain/issues/1758) | docToolchain v4 ADR-15 claims Bausteinsicht has no PlantUML exporter | docToolchain | low | — | — |

Already fixed on `main`, no issue needed:

* `status` and `health` required `--model` in v1.2.1; `main` finds the model like every other command (#692).
* Replacing the `init` sample model printed nine misleading `Relationship ... rejected` warnings in v1.2.1; `main` prints none.
* v1.2.1 exported no title, no legend and no relationship technology; `main` does (#642).

---

## BS-01: Documentation describes unreleased features without version markers

**Labels:** `documentation`, `release`
**Issue:** [docToolchain/Bausteinsicht#865](https://github.com/docToolchain/Bausteinsicht/issues/865)

### Summary

The documentation on `main` describes features that the latest release (v1.2.1) does not have. Nothing tells the reader which version a feature needs. A user who installs the release and follows the docs gets different output and cannot tell whether they made a mistake.

### Steps to reproduce

1. Install the latest release: `go install github.com/docToolchain/Bausteinsicht/cmd/bausteinsicht@latest` (resolves to v1.2.1).
2. Follow the data model reference: give a relationship `"technology": "HTTP/JSON"`.
3. Run `bausteinsicht export-diagram`.

### Expected

The output matches the documentation, or the documentation marks the feature as "since vX.Y".

### Actual

v1.2.1 emits `Rel(a, b, "label")` without technology, no `title` and no `LAYOUT_WITH_LEGEND()`. The documentation ([03_data_models.adoc](https://github.com/docToolchain/Bausteinsicht/blob/main/src/docs/spec/03_data_models.adoc), relationship property `technology`, #642; view property `legend`) describes all three. `main` produces them.

### Suggestion

* Publish the documentation per release, or mark features with "since vX.Y".
* Or release more often, so that the gap between `main` and the latest release stays small.

---

## BS-02: Renaming a view does not rename its existing draw.io page

**Labels:** `bug`, `sync`
**Issue:** [docToolchain/Bausteinsicht#866](https://github.com/docToolchain/Bausteinsicht/issues/866)

### Summary

When a view's `title` changes in the model, `sync` keeps the old name on the draw.io page tab. Only a page created from scratch gets the new name.

### Steps to reproduce

```bash
mkdir demo && cd demo
bausteinsicht init
# in architecture.jsonc: views.containers.title "Container View" -> "Building Blocks Level 1"
bausteinsicht sync
grep -o '<diagram [^>]*>' architecture.drawio
```

### Expected

`<diagram id="view-containers" name="Building Blocks Level 1">`

### Actual

```
Metadata/legend updated on 0 view page(s).
<diagram id="view-containers" name="Container View">
```

Deleting `architecture.drawio` and `.bausteinsicht-sync` and syncing again produces the new name.

### Evidence

The page name is only written when a page is created: `internal/drawio/document.go:121` (`AddPage`). Forward sync looks up existing pages by ID (`internal/sync/forward.go:279`) and does not touch their `name`.

### Suggestion

During forward sync, set the `name` attribute of an existing view page to the view title when they differ. Count it in the "Metadata/legend updated" line.

---

## BS-03: Merged arrows take the label of one relationship and the line style of another

**Labels:** `bug`, `export`, `design`
**Issue:** [docToolchain/Bausteinsicht#867](https://github.com/docToolchain/Bausteinsicht/issues/867)

### Summary

When relationship lifting maps several relationships onto the same `(from, to)` pair, the exported arrow takes its **label and technology from the first** relationship but becomes **dashed if any** of them is dashed (#518). The result is an arrow that combines attributes of different relationships and states something none of them says.

### Steps to reproduce

Model (shortened):

```jsonc
"relationships": {
  "uses":    { "notation": "uses" },
  "planned": { "notation": "planned", "dashed": true }
},
// ...
"relationships": [
  { "from": "editor.local-backend",  "to": "git-host", "label": "fetches and pushes", "technology": "git over HTTPS/SSH", "kind": "uses" },
  { "from": "editor.browser-editor", "to": "git-host", "label": "loads and saves without backend (R6)", "kind": "planned" }
],
"views": { "context": { "include": ["editor", "git-host"] } }
```

Run `bausteinsicht export-diagram --view context`.

### Expected

Either two arrows (one solid, one dashed), or one arrow whose label and style come from the same relationship.

### Actual

```
editor ..> git_host : "fetches and pushes [git over HTTPS/SSH]"
```

The existing, solid relationship is drawn as planned (dashed).

### Evidence

`internal/diagram/diagram.go:203-229` (`filterRelationships`): label and technology come from the first relationship seen for the pair; `Dashed` is OR-ed over all of them.

### Suggestion

* Deduplicate by `(from, to, kind)` instead of `(from, to)`, so that different kinds stay separate arrows; or
* take label and style from the same relationship, preferring solid ones; and
* consider a lifecycle `status` on relationships (elements already have one), so that "planned" does not have to be modelled as a relationship kind.

---

## BS-04: `--output` path check blocks relative `..` paths but lets every absolute path through

**Labels:** `bug`, `cli`, `security`
**Issue:** [docToolchain/Bausteinsicht#868](https://github.com/docToolchain/Bausteinsicht/issues/868)

### Summary

`export-diagram --output ../generated` fails with "contains directory traversal". The same target given as an absolute path, even one containing `..`, is accepted. The check blocks a legitimate use and protects nothing, because any absolute path is allowed.

### Steps to reproduce

```bash
cd model
bausteinsicht export-diagram --output ../generated
# --output: path "../generated" contains directory traversal
bausteinsicht export-diagram --output "$PWD/../generated"
# Exported: /…/generated/context.puml
```

### Evidence

`cmd/bausteinsicht/root.go:92-103` (`validatePathContainment`) calls `filepath.Clean` and then rejects a `..` component. `Clean` removes `..` from absolute paths (`/a/../b` becomes `/b`), so only relative paths can fail.

### Suggestion

Decide what the check should guarantee (SEC-001, SEC-016):

* If output may go anywhere the user asks for, which is normal for a CLI run by that user, drop the check for `--output`.
* If output must stay below a root (for example the model directory), resolve the path to an absolute one and compare it with that root, for absolute and relative input alike.

---

## BS-05: Lock file stays after every command and shows up as untracked in Git

**Labels:** `documentation`, `enhancement`
**Issue:** [docToolchain/Bausteinsicht#869](https://github.com/docToolchain/Bausteinsicht/issues/869)

### Summary

Every command that reads or writes the model leaves `<model>.lock` next to it. That is by design (`internal/model/lock.go:25-37`: the file "can be ignored in version control"), but neither `init` nor the user documentation says so. The file appears in `git status` and is easily committed by mistake.

### Steps to reproduce

```bash
bausteinsicht init && bausteinsicht sync && git status --short
# ?? architecture.jsonc.lock
```

### Suggestion

* `init` writes or extends a `.gitignore` with `*.jsonc.lock`, as `workspace fetch` already does for `.bausteinsicht-cache/`.
* Mention the file in the user manual next to `.bausteinsicht-sync` ("commit this one, ignore that one").

---

## BS-06: `asIs`/`toBe` has no example and no reference in the user manual

**Labels:** `documentation`
**Issue:** [docToolchain/Bausteinsicht#870](https://github.com/docToolchain/Bausteinsicht/issues/870)

### Summary

`asIs` and `toBe` are top-level model sections used by `bausteinsicht diff`. Tutorial 05 mentions them in two sentences ([05_analysis_evolution.adoc](https://github.com/docToolchain/Bausteinsicht/blob/main/src/docs/tutorial/05_analysis_evolution.adoc), "As-is vs. to-be"); the user manual does not mention them at all. There is no example of the JSON structure (`elements` map plus `relationships` array, `internal/model/types.go:95-98`), and the docs do not say how the snapshots relate to the main `model` section or to views.

### Suggestion

Add a manual section with a small example: a current model, a `toBe` with one added container and one changed relationship, and the output of `bausteinsicht diff`. State whether views and exports can show the `toBe` state.

---

## BS-07: `--version` prints `dev` after `go install`

**Labels:** `bug`, `cli`
**Issue:** [docToolchain/Bausteinsicht#871](https://github.com/docToolchain/Bausteinsicht/issues/871)

### Summary

The version is injected via ldflags (`cmd/bausteinsicht/main.go:5`, `var version = "dev"`). Binaries built by `go install …@v1.2.1`, which the installation guide offers, report `bausteinsicht version dev`. Bug reports then carry no usable version.

### Suggestion

When `version == "dev"`, fall back to `runtime/debug.ReadBuildInfo()`: `Main.Version` holds the module version (`v1.2.1`) for `go install`, and the `vcs.revision` setting holds the commit for local builds.

---

## BS-08: Generated documentation files get mode 0600

**Labels:** `enhancement`
**Issue:** [docToolchain/Bausteinsicht#872](https://github.com/docToolchain/Bausteinsicht/issues/872)

### Summary

`init` and `export-diagram` write files with mode 0600 (`cmd/bausteinsicht/init.go:51,72`, `cmd/bausteinsicht/export_diagram.go:55`). The model, the template and exported diagrams are documentation, not secrets. With 0600 a documentation build running as another user (for example in a Docker container with a different UID) cannot read them. The code itself says "output files are non-sensitive documentation" (`export_diagram.go:55`).

### Suggestion

Write model, template, diagrams and exports with 0644 (and let the umask apply). Keep 0600 for the lock file and cache metadata.

---

## BS-09: `filestore` in a context view renders as `Container`

**Labels:** `enhancement`, `export`
**Issue:** [docToolchain/Bausteinsicht#873](https://github.com/docToolchain/Bausteinsicht/issues/873)

### Summary

The kind `filestore` maps to the C4 macro `Container` (`internal/diagram/diagram.go:257`). In a view without `scope`, such as a system context, this forces `!include <C4/C4_Container>` and draws a container in a diagram that otherwise shows only people and systems. In our model the file store (a Git working copy) lies outside the system, so `SystemDb_Ext` fits better; the `c4` override in the specification solved it.

### Steps to reproduce

Model with `user` (actor), `app` (system), `files` (filestore), view `context` including `*`:

```
!include <C4/C4_Container>
Container(files, "Files", "")
```

### Suggestion

* Map `filestore` like `datastore` (`ContainerDb`), and outside a scoped view to `SystemDb`/`SystemDb_Ext`; or
* document the `c4` override with this case as the example. The README only names `"c4": "Person"`.

---

## BS-10: Sync truncates an element's description and clears its technology in the model after the element becomes a boundary

Issue: [docToolchain/Bausteinsicht#874](https://github.com/docToolchain/Bausteinsicht/issues/874)

Labels: `bug`
Severity: high (silent data loss in the model, the source of truth)
Found with: `main` 65b5d75

### Summary

When one sync both changes a field of an element (here: adds `technology`) and creates a view in which that element is the scope boundary, the next syncs write a truncated description (59 characters plus `…`) and an empty technology back into the JSONC model. Nothing asks for confirmation; the model is damaged after three ordinary `sync` runs.

### Steps to reproduce

```jsonc
// architecture.jsonc, step 1
{
  "specification": { "elements": {
    "system":    { "notation": "Software System", "container": true },
    "container": { "notation": "Container", "container": true },
    "component": { "notation": "Component" } } },
  "model": { "s": { "kind": "system", "title": "S", "children": {
    "c": { "kind": "container", "title": "C",
           "description": "A description that is clearly longer than sixty characters in total" } } } },
  "views": { "containers": { "title": "Containers", "scope": "s", "include": ["s.*"] } }
}
```

1. `bausteinsicht sync` (creates the draw.io file).
2. In one edit: add `"technology": "Go"` to `c`, give `c` a child `"x": { "kind": "component", "title": "X" }`, and add the view `"components": { "title": "Components", "scope": "s.c", "include": ["s.c.*"] }`.
3. Run `bausteinsicht sync` three times.

### Expected

The model keeps `"technology": "Go"` and the full description.

### Actual

```
Forward (model → draw.io): 1 added, 2 updated, 0 deleted
Reverse (draw.io → model): 0 added, 1 updated, 0 deleted
Reverse (draw.io → model): 0 added, 1 updated, 0 deleted
```

```jsonc
"c": { "kind": "container", "title": "C", "technology": "",
       "description": "A description that is clearly longer than sixty characters …",
```

### Evidence

* `internal/sync/forward.go:1188` (`resolveElementFields`): for a change with `Field` set, it reads the current values with `ReadElementFields`. A boundary cell has no sub-cells, so this falls back to `ParseLabel` on the HTML label, whose description is truncated to `maxLabelDescLen` (60, `internal/drawio/label.go:27`). The tooltip is used only if that description is empty. The truncated text is then written to the boundary's `tooltip`.
* `internal/sync/diff.go:315` (`snapshotOfElementCell`) reads the description from the `tooltip` first. On the next sync the truncated tooltip differs from the last-synced state and counts as a user edit in draw.io; reverse sync writes it into the model. The technology is lost the same way, because the boundary label carries no technology line.
* Workaround used in this project: restore the model, delete the `.drawio` file and the sync state, run `sync` again.

### Suggestion

* In `resolveElementFields`, read the description from the `tooltip` first, as `snapshotOfElementCell` does, and the technology from the `technology` attribute.
* Never accept a description that ends in `…` and equals a truncation of the last-synced value as a draw.io edit.
* Add an e2e test: change a field of an element and give it its own scoped view in the same sync; three further syncs must leave the model unchanged.

## BS-11: Missing `<kind>_boundary` template only warns; the boundary falls back to an unstyled box

Issue: [docToolchain/Bausteinsicht#875](https://github.com/docToolchain/Bausteinsicht/issues/875)

Labels: `documentation`, `enhancement`
Severity: low
Found with: `main` 65b5d75

### Summary

A kind with `"container": true` needs a `<kind>_boundary` template when it becomes the scope of a view. The template created by `init` has `system_boundary` and `container_boundary`, but not `ui_boundary`, although it has a `ui` template. Giving a `ui` element children and a scoped view prints `WARNING: no boundary template for kind: ui_boundary` and draws an unstyled 400 × 300 box (`internal/sync/forward.go:711-716`).

### Suggestion

* Fall back to `container_boundary` (or to the style of `<kind>`) instead of an unstyled box.
* `validate` reports kinds with `"container": true` that lack a boundary template.
* Document the `<kind>_boundary` naming rule in the user manual.

## DT-01 (docToolchain): docToolchain 3.5.0 needs Graphviz for exported C4-PlantUML

**Status:** fixed in v4. `./dtcw4 local generateHTML` renders the same files without Graphviz. No issue needed unless 3.x gets another release.

**Repository:** `docToolchain/docToolchain`
**Labels:** `plantuml`

### Summary

`./dtcw local generateHTML` (docToolchain 3.5.0) renders the C4-PlantUML that Bausteinsicht exports as an error image: "Cannot find Graphviz … Dot executable: /opt/local/bin/dot". Standalone PlantUML 1.2026.10 rendered the same files on the same machine without Graphviz.

### Workaround

Wrap the generated file and switch to the Smetana layout:

```asciidoc
[plantuml, bs-context, svg]
----
!pragma layout smetana
!include generated/context.puml
----
```

### Suggestion

Update the bundled PlantUML, or document Graphviz as a requirement for C4 diagrams together with the Smetana workaround.

---

## DT-02 (docToolchain v4): `generateHTML` flattens the output; documents with the same file name overwrite each other

**Repository:** `docToolchain/docToolchain` (branch `main-4.x`)
**Issue:** [docToolchain/docToolchain#1757](https://github.com/docToolchain/docToolchain/issues/1757)
**Labels:** `bug`

### Summary

docToolchain v4 writes every entry of `inputFiles` directly into `build/html5/`, without the subdirectory of the source. Two documents with the same file name in different directories produce the same output file; the second silently overwrites the first. docToolchain 3.5.0 kept the subdirectories (`build/html5/spec/r0/index.html`).

### Steps to reproduce

```groovy
inputFiles = [
    [file: 'spec/r0/index.adoc',      formats: ['html']],
    [file: 'architecture/index.adoc', formats: ['html']],
]
```

```
./dtcw4 local generateHTML
Processing: spec/r0/index.adoc
  -> …/build/html5/index.html (179.5 KB)
Processing: architecture/index.adoc
  -> …/build/html5/index.html (35.4 KB)
HTML generation completed successfully.
```

### Expected

`build/html5/spec/r0/index.html` and `build/html5/architecture/index.html`, as in v3; or at least an error when two inputs map to the same output file.

### Actual

One `build/html5/index.html`, containing only the architecture page. The build reports success.

### Evidence

`scripts/generateHTML.groovy` (main-4.x, `522be60`) passes the same `toDir(htmlOutputDir)` for every input file and builds the output name from `sourceFile.name` only. All images also land in one shared `build/html5/images/`, so diagram targets must be unique across documents.

### Suggestion

Use `toDir(new File(htmlOutputDir, <relative directory of entry.file>))`, as v3 did, and keep `imagesdir` relative to that directory. Fail the build when two inputs resolve to the same output file.

### Workaround

Give entry documents unique file names (here: `architecture/architecture.adoc`).

---

## DT-03 (docToolchain v4): ADR-15 claims Bausteinsicht has no PlantUML exporter

Issue: [docToolchain/docToolchain#1758](https://github.com/docToolchain/docToolchain/issues/1758)

ADR-15 and the related technical-debt item state that Bausteinsicht cannot export PlantUML, so docToolchain keeps its Level-1 view by hand in two places. `bausteinsicht export-diagram` exports C4-PlantUML already in v1.2.1; it validates and exports docToolchain's own `level1-container.jsonc` without changes.

## What worked well

Not issues; listed so that the findings are read in proportion.

* The C4-PlantUML export uses the standard library include (`!include <C4/...>`) and plugs straight into a docToolchain pipeline.
* Relationship lifting turns container-level relationships into correct system-level arrows in the context view.
* Reverse sync changes only the edited value in the JSONC file; comments and formatting stay intact.
* Conflicts are reported with model value, draw.io value and last synced value; the model wins, as documented.
* `validate`, `find`, `status` and `health` with `--format json` are convenient for agents.
* `docLinks` connect personas and containers to the PRD and the specification.
