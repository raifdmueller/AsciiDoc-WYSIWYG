/** #56: the sample project of the demo. Every file is real AsciiDoc; Asciidoctor renders it as shown. */
export const SAMPLE_PROJECT: Readonly<Record<string, string>> = {
  "index.adoc": `= Welcome to the AsciiDoc editor

This is a demo. You edit a real AsciiDoc file, and nothing leaves this browser tab.
A reload starts again from the original text.

To see every AsciiDoc feature and what the editor does with it, choose Open in the toolbar and
open "features.adoc".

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

== Code

Code blocks are edited as plain text, and saved exactly as typed:

[source,shell]
----
echo "Spaces  stay  as  typed."
----

== What stays read-only

The editor shows blocks it cannot edit yet, and protects them:

____
Quotes follow in a later release.
____

== Boxes, tables and pictures

Insert in the toolbar adds a note, a sidebar, code, a table or a picture.
A right click on any block, or Shift+F10, shows the commands for that block.
Ctrl+/ lists every keyboard shortcut.

== Working with others

Press "Simulate a colleague" at the top, change this paragraph, then save.
The editor combines both changes and shows the result before you save it.

Press "Show the AsciiDoc file" to see what a save wrote: only the lines you changed differ.
`,
  "features.adoc": `= AsciiDoc feature tour
:product: AsciiDoc editor
:description: The AsciiDoc features in one document, and what the editor does with each.

This document collects the AsciiDoc features in one place.
Each section says what you can edit and what the editor keeps read-only for now.
Grey boxes marked "not editable yet" are shown as their AsciiDoc source; the editor never changes them.

== Paragraphs and formatting

Paragraphs are editable.
Text can be *bold*, _italic_ or \`monospace\`, also in the middle of a w**or**d.
A link keeps its target: https://asciidoctor.org[Asciidoctor].
A bare web address stays a link: https://docs.asciidoctor.org.

Some parts of a paragraph are shown but locked, so that the editor never breaks them:
the attribute {product}, a cross reference to <<lists>>,
and a footnote.footnote:[Footnotes are kept as written.]
You can type around them, and Backspace removes such a part as a whole.

== Headings

Headings are editable. The style menu changes their level.

=== A section one level deeper

Sections can nest.

==== And one more level

The editor keeps the section structure intact: a heading cannot skip a level.

[[lists]]
== Lists

Bulleted lists:

* First item
* Second item
** A nested item
* Third item

Numbered lists:

. Prepare
. Write
. Review

A checklist and a description list stay read-only for now:

* [x] Written
* [ ] Reviewed

Editor:: The tool you are using.
Writer:: You.

== Notes and warnings

NOTE: A note paragraph. The style menu changes its kind.

TIP: A tip.

IMPORTANT: Something important.

CAUTION: Be careful here.

WARNING: Something can go wrong.

== Boxes

[NOTE]
.A note with a title
====
A box can hold several paragraphs.

* and lists,
* like this one.
====

.A sidebar
****
Sidebars hold background information.
The Box menu in the toolbar changes a box's kind or removes it.
****

.An example
=====
Examples can hold other boxes:

[TIP]
====
A tip inside an example.
====
=====

== Code

Code blocks are editable as plain text.
Enter starts a new line and Tab inserts four spaces.
The code menu sets the language.

[source,bash]
----
./gradlew build
echo "Spaces  stay  as  typed."
----

A listing without a language:

----
plain listing text
----

A literal block:

....
Literal text, shown as typed.
....

Code whose text Asciidoctor would change stays read-only, for example with substitutions:

[source,bash,subs="attributes+"]
----
echo "{product}"
----

== Tables

Cells of simple tables are editable, with formatting and links.
Tab and Shift+Tab move between cells; Tab in the last cell adds a row.
The Table menu, or a right click on a cell, inserts and deletes rows and columns.

.Release plan
[cols="1,3",options="header"]
|===
|Release |Content
|R1 |Paragraphs, headings, lists, links
|R2 |Boxes, code, *tables*, images
|===

A cell whose text the editor cannot read yet is locked; its neighbours stay editable:

[cols="1,2"]
|===
|Plain text |Build C++ code
|===

A table with merged cells stays read-only:

|===
|Name |Value
2+|One cell over two columns
|===

== Images

Double-click a picture to change its description and title.
Insert, then Picture… adds one: from the project, or uploaded from this computer.

image::images/overview.png[Overview of the editor,400]

== Quotes

[quote,Antoine de Saint-Exupéry]
____
Perfection is achieved not when there is nothing more to add,
but when there is nothing left to take away.
____

[verse,Anonymous]
____
Short lines
keep their breaks.
____

== Other blocks

An open block:

--
Open blocks group content without a frame.
--

A passthrough block goes to the output as is:

++++
<p>Raw HTML</p>
++++

A horizontal rule:

'''

// A comment: Asciidoctor does not show it, and neither does the editor.

The editor keeps the comment above, which you do not see, exactly where it is.
`,
  "guides/writing-tips.adoc": `= Writing tips

Use Open in the toolbar to switch between documents.
Unsaved text is kept as a draft in your browser.

== Short paragraphs

One thought per paragraph makes a document easy to read and easy to review.
`,
};
