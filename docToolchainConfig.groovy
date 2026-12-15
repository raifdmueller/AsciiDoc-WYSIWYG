// docToolchain configuration, see https://doctoolchain.org/
outputPath = 'build'

inputPath = 'src/docs'

inputFiles = [
    [file: 'prd.adoc',           formats: ['html']],
    [file: 'spec/r0/index.adoc', formats: ['html']],
    [file: 'architecture/architecture.adoc', formats: ['html']],
    [file: 'architecture/adr/ADR-001-c4-model-with-bausteinsicht.adoc', formats: ['html']],
]

imageDirs = []

taskInputsDirs = []

taskInputsFiles = []
