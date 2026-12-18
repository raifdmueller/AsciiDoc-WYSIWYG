/** #56: the sample project of the demo. Every file is real AsciiDoc; Asciidoctor renders it as shown. */
export const SAMPLE_PROJECT: Readonly<Record<string, string>> = {
  "index.adoc": `= Welcome to the AsciiDoc editor

This is a demo. You edit a real AsciiDoc file, and nothing leaves this browser tab.
A reload starts again from the original text.

New here? Choose "Getting started" in the yellow bar at the top: ten short steps teach you the editor.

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
"Keyboard shortcuts" at the end of the toolbar lists every shortcut.

== Working with others

Press "Simulate a colleague" at the top, change this paragraph, then save.
The editor combines both changes and shows the result before you save it.

Press "Show the AsciiDoc file" to see what a save wrote: only the lines you changed differ.
`,
  "getting-started.adoc": `= Getting started

This tutorial takes ten minutes.
Each step asks you to change this document and tells you what you see when it worked.
On macOS, press Cmd where a step says Ctrl.
Nothing leaves this browser tab, and a reload starts again.

== Step 1: Type a word

Click at the end of the next sentence and type your name.

My name is

"Unsaved changes" appears at the top of the page, next to the name of the document.

== Step 2: Split a paragraph and join it again

Click right before "Second" in the next paragraph and press Enter.

First half of the paragraph. Second half of the paragraph.

The paragraph splits into two.
Press Backspace, and the two halves join again.

== Step 3: Make a word bold

Select the word "important" in this sentence and press Ctrl+B, or choose Bold in the toolbar.

The word turns bold.
While the cursor is in it, the Bold button looks pressed.

== Step 4: Add an item to a list

Click at the end of the last item, press Enter and type "Milk".

* Apples
* Bread

"Milk" appears as a third item with its own bullet.

== Step 5: Turn a sentence into a note

Click into the next sentence and choose Note in the Style list of the toolbar.

Remember to save before you close the tab.

The sentence moves into a coloured box labelled "Note".

== Step 6: Insert a table

Click into the next sentence and choose Table in the Insert list of the toolbar.

My week at a glance.

A table with three columns appears below the sentence, and the cursor is in its first cell.
Type "Day", press Tab and type "Task".
Tab moves to the next cell.

== Step 7: Describe a picture

Double-click the picture, or click it and press Enter.
Under Description, write what the picture shows, such as "A yellow flower".
Under Title, write "My first picture" and choose OK.

image::images/flower.svg[]

The title appears below the picture.
People who cannot see the picture hear the description instead.

== Step 8: Undo and redo

Press Ctrl+Z, or choose Undo in the toolbar.

The title below the picture disappears again.
Press Ctrl+Y, or choose Redo, and it comes back.

== Step 9: Save

Choose Save in the toolbar, or press Ctrl+S.

"Saving…" appears at the top, then "Saved".

== Step 10: See what changed in the file

Choose "Show the AsciiDoc file" in the yellow bar at the top.

The file contains your name, the bold word, the new item, the note, the table and the picture title.
Every line you did not touch stays exactly as it was.

== What to try next

* A right click on any block, or Shift+F10, shows the commands for that block.
* "Keyboard shortcuts" at the end of the toolbar lists every shortcut.
* "Simulate a colleague" in the yellow bar shows what happens when someone else changes the same document.
* Open in the toolbar lists the other documents, such as "features.adoc" with every AsciiDoc feature.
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

/** #112: the picture of the tutorial, step 7. A plain drawing, so the demo needs no binary file. */
const FLOWER =
  `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="0 0 200 200">
  <rect width="200" height="200" fill="#e8f4ff"/>
  <rect x="96" y="100" width="8" height="90" fill="#3a8a3a"/>
  <g fill="#f5c400">
    <circle cx="100" cy="60" r="24"/>
    <circle cx="140" cy="80" r="24"/>
    <circle cx="125" cy="122" r="24"/>
    <circle cx="75" cy="122" r="24"/>
    <circle cx="60" cy="80" r="24"/>
  </g>
  <circle cx="100" cy="92" r="20" fill="#8a5a00"/>
</svg>
`;

/** #112: the pictures of the sample project, by path. */
export const SAMPLE_PICTURES: Readonly<Record<string, Uint8Array>> = {
  "images/flower.svg": new TextEncoder().encode(FLOWER),
};
