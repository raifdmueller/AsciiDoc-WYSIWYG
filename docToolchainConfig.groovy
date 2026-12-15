// docToolchain configuration, see https://doctoolchain.org/
outputPath = 'build'

inputPath = 'src/docs'

inputFiles = [
    [file: 'prd.adoc',           formats: ['html']],
    [file: 'spec/r0/index.adoc', formats: ['html']],
]

imageDirs = []

taskInputsDirs = []

taskInputsFiles = []
