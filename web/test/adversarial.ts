/**
 * Hostile documents for the classifier and serializer (R-02), each with the finding it comes from:
 * review findings SPEC-01, -02, -05, -14 and cases found later by the oracle (#5, #7).
 * Near misses around every rule are included, so a rule that is too eager also shows up.
 */
export interface Adversarial {
  origin: string;
  source: string;
}

export const ADVERSARIAL: Adversarial[] = [
  {
    origin: "SPEC-01 fenced block with blank line",
    source: "Intro.\n\n```\ncode\n\nmore code\n```\n",
  },
  { origin: "SPEC-01 fenced block with language", source: "Intro.\n\n```ruby\ncode\n```\n" },
  {
    origin: "SPEC-01 delimiter with trailing space",
    source: "Intro.\n\n---- \ncode\n\ncode2\n---- \n",
  },
  { origin: "SPEC-01 open block with trailing space", source: "Intro.\n\n-- \ntext\n\nmore\n--\n" },
  { origin: "SPEC-01 long table delimiter", source: "Intro.\n\n|====\n|a |b\n\n|c |d\n|====\n" },
  { origin: "SPEC-01 metadata across a blank line", source: "Intro.\n\n[source]\n\nsome code\n" },
  {
    origin: "SPEC-01 attribute continuation",
    source: "Intro.\n\n:desc: first part \\\nsecond part\n\nAfter.\n",
  },
  { origin: "SPEC-14 three slashes are text", source: "Intro.\n\n/// text here\n" },
  { origin: "SPEC-14 Markdown heading", source: "Intro.\n\n# Heading\n\nText.\n" },
  { origin: "SPEC-05 roman list", source: "Intro.\n\ni) first\nii) second\n" },
  { origin: "SPEC-05 upper roman list", source: "Intro.\n\nIV) first\n" },
  { origin: "SPEC-05 near miss: a) is text", source: "Intro.\n\na) first\n" },
  {
    origin: "SPEC-02 two-line document title",
    source: "My Doc\n======\n\nIt is 'fine' and +mono+ here.\n",
  },
  { origin: "SPEC-02 compat mode", source: ":compat-mode:\n\nIt is 'fine' here.\n" },
  { origin: "C-08 indented continuation line", source: "Text first\n  indented second\n" },
  { origin: "C-08 comment inside a paragraph", source: "Line one\n// note\nLine two\n" },
  { origin: "C-02 comment between metadata and block", source: "[NOTE]\n// a comment\nText.\n" },
  { origin: "#5 paragraph continues across ifdef", source: "Text.\nifdef::x[]\nmore\nendif::[]\n" },
  {
    origin: "#5 paragraph continues across ifndef",
    source: "Text.\nifndef::x[]\nmore\nendif::[]\nTail.\n",
  },
  {
    origin: "#5 paragraph continues across include",
    source: "Text.\ninclude::nope.adoc[]\nTail.\n",
  },
  { origin: "#5 single-line conditional", source: "Text.\nifdef::x[Inline.]\nTail.\n" },
  {
    origin: "C-01 single-line conditional alone",
    source: "ifdef::backend-html5[Only in HTML.]\n\nAfter.\n",
  },
  { origin: "C-06 block title", source: "Intro.\n\n.Title\nText.\n" },
  { origin: "C-06 anchor", source: "Intro.\n\n[[id]]\nText.\n" },
  { origin: "C-08 description list", source: "Term:: definition\n\nText.\n" },
  {
    origin: "C-07b two-line section title",
    source: "Getting started\n---------------\n\nInstall the tool first.\n",
  },
  { origin: "VR-10 escape forms are plain", source: "Use ++*stars*++ in C{plus}{plus}.\n" },
  { origin: "VR-10 guarded list marker", source: "{empty}- not a list\n" },
  { origin: "VR-10 escapes keep neighbours apart", source: "pass ++(++{plus}++(++\n" },
  { origin: "C-08 near miss: dash at line end", source: "Some text --\nwith a dash line\n" },
  { origin: "C-07b underline as delimiter", source: "Text\n----\n" },
  { origin: "C-07b level-0 underline", source: "Text\n====\n" },
  { origin: "C-07b level-2 underline", source: "Abc\n~~~\n\nMore.\n" },
  { origin: "C-08 thematic break", source: "Text.\n\n'''\n\nMore.\n" },
  { origin: "#7 thematic break with four quotes", source: "Text.\n\n''''\n\nMore.\n" },
  { origin: "#7 thematic break with six quotes", source: "Text.\n\n''''''\n\nMore.\n" },
  { origin: "BR-13 BOM and CRLF", source: "\ufeff= T\r\n\r\nWindows text.\r\nSecond line.\r\n" },
  {
    origin: "C-04 second level-0 title",
    source: "= T\n\nText.\n\n= Second level-0 title\n\nMore.\n",
  },
  { origin: "C-08 attribute entry inside a group", source: "Text\n:attr: value\n" },
  { origin: "C-07 text right below a title", source: "== Section\nText right below the title.\n" },
  { origin: "C-08 list continuation", source: "Text.\n+\nContinued.\n" },
  { origin: "C-08 admonition inside a group", source: "Text\nNOTE: inline\n" },
  { origin: "C-08 callout", source: "<1> callout\n" },
  { origin: "C-08 list item with continued line", source: "* item\ncontinued line\n\nAfter.\n" },
  { origin: "Fagan F-03 block title with two dots", source: "Intro.\n\n..x title\nText.\n" },
  { origin: "Fagan F-03 attribute name with a space", source: "Intro.\n\n:foo bar: x\n\nAfter.\n" },
  { origin: "Fagan F-03 attribute name with a dot", source: "Intro.\n\n:a.b: x\n\nAfter.\n" },
  { origin: "Fagan F-03 three dots are text", source: "Intro.\n\n...x text\n" },
  { origin: "#28 empty term takes the next block", source: "Term::\n\n_Text_.\n" },
  { origin: "#28 empty term across a comment", source: "Term;;\n// c\n\nText.\n" },
  { origin: "#28 near miss: term with text", source: "Term:: desc\n\n_Text_.\n" },
  { origin: "#28 callout list", source: "Text.\n\n<1> Prints `x`.\n" },
  { origin: "#28 callout list with a dot", source: "Text.\n\n<.> Install it.\n" },
  {
    origin: "#28 part intro of a book",
    source: "= Book\n:doctype: book\n\n= Part\n\n_Intro_ text.\n\n== Chapter\n\nText.\n",
  },
  { origin: "#57 VR-17 plus sign between words", source: "Press Shift+Tab, a+b c+d, x+y+z.\n" },
  { origin: "#57 VR-17 plus sign in list items", source: "* Press Shift+Tab.\n* Done.\n" },
  {
    origin: "#57 VR-17 plus sign next to spans and atoms",
    source: "*a+b* _c+d_ `e+f` g+h{empty}i a+b`c` see <<x,a+b>> and https://x.org/a+b[a+b]\n",
  },
  {
    origin: "#57 VR-17 near misses: a plus sign that may open or close a passthrough",
    source: "a+b+ c, x +y+z, a+b++c++d, C++ and 1+\n",
  },
];
