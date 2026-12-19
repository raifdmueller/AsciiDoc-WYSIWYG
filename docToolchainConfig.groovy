// docToolchain configuration, see https://doctoolchain.org/
outputPath = 'build'

inputPath = 'src/docs'

// #145: generateSite renders every .adoc and .md below inputPath as a page of the microsite;
// files whose names start with _ are partials that other documents include.

imageDirs = []

taskInputsDirs = []

taskInputsFiles = []

// #145: the documentation is a docToolchain microsite (generateSite). Pages link each other by
// relative paths, so the site works under any folder, such as docs/ next to the demo.
microsite = [:]
microsite.with {
    contextPath = '/'
    title = 'AsciiDoc WYSIWYG Editor'
    footerText = '<small>built with <a href="https://doctoolchain.org">docToolchain</a> &middot; powered by <a href="https://asciidoctor.org">Asciidoctor</a></small>'
    footerGithub = 'https://github.com/raifdmueller/AsciiDoc-WYSIWYG'
    issueUrl = 'https://github.com/raifdmueller/AsciiDoc-WYSIWYG/issues/new'
    branch = 'main'
    gitRepoUrl = 'https://github.com/raifdmueller/AsciiDoc-WYSIWYG/edit/main/src/docs'
    // The menu in reading order. The codes are the top folders of src/docs, or the :jbake-menu:
    // of index.adoc and prd.adoc.
    menu = [
        product: 'Product',
        spec: 'Specifications',
        architecture: 'Architecture',
        reports: 'Reports',
        test: 'Test',
        reviews: 'Reviews',
    ]
    // Every document is a published page; docToolchain would mark pages two folders deep without
    // a number in their names (ADRs, spikes, specifications) as drafts.
    customConvention = """
        headers.status = 'published'
    """.stripIndent()
}
