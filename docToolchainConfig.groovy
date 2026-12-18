// docToolchain configuration, see https://doctoolchain.org/
outputPath = 'build'

inputPath = 'src/docs'

inputFiles = [
    [file: 'index.adoc',                                                           formats: ['html']],
    [file: 'prd.adoc',                                                             formats: ['html']],
    [file: 'spec/r0/specification-r0.adoc',                                        formats: ['html']],
    [file: 'spec/r1/specification-r1.adoc',                                        formats: ['html']],
    [file: 'spec/r2/specification-r2.adoc',                                        formats: ['html']],
    [file: 'spec/r3/specification-r3.adoc',                                        formats: ['html']],
    [file: 'architecture/architecture.adoc',                                       formats: ['html']],
    [file: 'architecture/adr/ADR-001-c4-model-with-bausteinsicht.adoc',            formats: ['html']],
    [file: 'architecture/adr/ADR-002-line-based-classifier.adoc',                  formats: ['html']],
    [file: 'architecture/adr/ADR-003-escape-forms.adoc',                           formats: ['html']],
    [file: 'architecture/adr/ADR-004-editor-engine.adoc',                          formats: ['html']],
    [file: 'architecture/adr/ADR-005-backend-single-binary.adoc',                  formats: ['html']],
    [file: 'architecture/adr/ADR-006-git-access-via-cli.adoc',                     formats: ['html']],
    [file: 'architecture/adr/ADR-007-edit-model.adoc',                             formats: ['html']],
    [file: 'architecture/adr/ADR-008-inline-model-and-reader-contract.adoc',       formats: ['html']],
    [file: 'architecture/adr/ADR-009-merge-in-the-editor.adoc',                    formats: ['html']],
    [file: 'architecture/adr/ADR-010-boxes-in-the-flat-edit-model.adoc',           formats: ['html']],
    [file: 'architecture/adr/ADR-011-tables-as-table-nodes.adoc',                  formats: ['html']],
    [file: 'architecture/adr/ADR-012-images-and-saves-off-the-working-tree.adoc',  formats: ['html']],
    [file: 'architecture/adr/ADR-014-storage-port-for-git-mode.adoc',            formats: ['html']],
    [file: 'architecture/spikes/S-1-source-preserving-asciidoc.adoc',              formats: ['html']],
    [file: 'architecture/spikes/S-2-editor-engine.adoc',                           formats: ['html']],
    [file: 'architecture/spikes/S-3-git-host-apis.adoc',                           formats: ['html']],
    [file: 'architecture/spikes/S-4-backend-single-binary.adoc',                   formats: ['html']],
    [file: 'architecture/spikes/S-5-tiptap-asciidoc.adoc',                         formats: ['html']],
    [file: 'architecture/spikes/S-6-edit-model.adoc',                              formats: ['html']],
    [file: 'architecture/spikes/S-7-inline-formatting.adoc',                       formats: ['html']],
    [file: 'architecture/spikes/S-8-container-blocks.adoc',                        formats: ['html']],
    [file: 'architecture/spikes/S-9-tables.adoc',                                  formats: ['html']],
    [file: 'architecture/spikes/S-10-images-and-saves-with-files.adoc',            formats: ['html']],
    [file: 'architecture/spikes/S-11-git-mode-drafts-and-publish.adoc',            formats: ['html']],
    [file: 'reports/asciidoc-limits.adoc',                                         formats: ['html']],
    [file: 'test/charter-r0-editing.adoc',                                         formats: ['html']],
    [file: 'test/charter-r1-structure.adoc',                                       formats: ['html']],
    [file: 'test/charter-r2-rich-structure.adoc',                                  formats: ['html']],
    [file: 'test/usability-r1.adoc',                                               formats: ['html']],
    [file: 'test/windows-guide.adoc',                                              formats: ['html']],
]

imageDirs = []

taskInputsDirs = []

taskInputsFiles = []
