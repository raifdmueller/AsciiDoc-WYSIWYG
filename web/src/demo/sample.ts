/** #56: the sample project of the demo. Every file is real AsciiDoc; Asciidoctor renders it as shown. */
export const SAMPLE_PROJECT: Readonly<Record<string, string>> = {
  "index.adoc": `= Welcome to the AsciiDoc editor

This is a demo. You edit a real AsciiDoc file, and nothing leaves this browser tab.
A reload starts again from the original text.

== Try the basics

Click into a paragraph and type.
Press Enter to split a paragraph, and Backspace at its start to join it again.

Select a word and make it *bold*, _italic_ or \`monospace\`.
Links stay links: https://docs.asciidoctor.org[AsciiDoc documentation].

== Lists

* Bulleted lists keep their markers.
* Tab moves an item one level deeper, Shift and Tab move it back.

Numbered lists work the same way:

. The toolbar turns a paragraph into a list item.
. Enter at the end of an item starts the next one.

== What stays read-only

The editor shows blocks it cannot edit yet, and protects them:

[source,shell]
----
echo "Code blocks stay exactly as they are."
----

|===
|Tables |follow in a later release
|===

== Working with others

Press "Simulate a colleague" at the top, change this paragraph, then save.
The editor combines both changes and shows the result before you save it.

Press "Show the AsciiDoc file" to see what a save wrote: only the lines you changed differ.
`,
  "guides/writing-tips.adoc": `= Writing tips

Use Open in the toolbar to switch between documents.
Unsaved text is kept as a draft in your browser.

== Short paragraphs

One thought per paragraph makes a document easy to read and easy to review.
`,
};
