// docToolchain configuration, see https://doctoolchain.org/
outputPath = 'build'

inputPath = 'src/docs'

inputFiles = [
    [file: 'prd.adoc',           formats: ['html']],
    [file: 'spec/r0/index.adoc', formats: ['html']],
    [file: 'spec/r1/specification-r1.adoc', formats: ['html']],
    [file: 'architecture/architecture.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-001-c4-model-with-bausteinsicht.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-002-line-based-classifier.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-003-escape-forms.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-004-editor-engine.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-005-backend-single-binary.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-006-git-access-via-cli.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-007-edit-model.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-008-inline-model-and-reader-contract.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-009-merge-in-the-editor.adoc', formats: ['html']],
    [file: 'architecture/spikes/S-1-source-preserving-asciidoc.adoc', formats: ['html']],
    [file: 'architecture/spikes/S-2-editor-engine.adoc', formats: ['html']],
    [file: 'architecture/spikes/S-4-backend-single-binary.adoc', formats: ['html']],
    [file: 'architecture/spikes/S-5-tiptap-asciidoc.adoc', formats: ['html']],
    [file: 'architecture/spikes/S-6-edit-model.adoc', formats: ['html']],
    [file: 'architecture/spikes/S-7-inline-formatting.adoc', formats: ['html']],
    [file: 'test/charter-r0-editing.adoc', formats: ['html']],
]

imageDirs = []

taskInputsDirs = []

taskInputsFiles = []
