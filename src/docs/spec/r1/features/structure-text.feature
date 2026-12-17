@UC-03
Feature: Structure text with paragraphs and headings
  As a writer
  I want to start, join and remove paragraphs and make headings
  So that I can organise a document the way I do in Word

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      = Title

      First paragraph
      goes on here.

      ----
      code
      ----

      Second paragraph.
      """
    And the writer has opened "index.adoc"

  @REQ-048 @BR-16
  Scenario: Enter splits a paragraph and the diff stays local
    When the writer places the cursor after "First paragraph"
    And the writer presses Enter
    And the writer saves
    Then the document contains:
      """
      = Title

      First paragraph

      goes on here.

      ----
      code
      ----

      Second paragraph.
      """

  @REQ-048
  Scenario: Enter at the end of a paragraph creates an empty paragraph
    When the writer places the cursor at the end of "Second paragraph."
    And the writer presses Enter
    Then the editor shows an empty paragraph after "Second paragraph."
    And the empty paragraph shows the placeholder "Empty paragraphs are not saved."

  @REQ-049 @BR-16
  Scenario: Backspace at the start of a paragraph joins it to the one before
    Given the writer split "First paragraph" from "goes on here."
    When the writer places the cursor at the start of "goes on here."
    And the writer presses Backspace
    Then the document is unchanged
    And Save is disabled

  @REQ-049 @BR-17
  Scenario: Backspace after a read-only block changes nothing
    When the writer places the cursor at the start of "Second paragraph."
    And the writer presses Backspace
    Then the document is unchanged

  @REQ-050 @BR-17
  Scenario Outline: Edits that touch a read-only block are refused
    When the writer selects from "First" to "Second"
    And the writer <action>
    Then the document is unchanged
    And the editor shows the hint M-05

    Examples:
      | action         |
      | types "x"      |
      | presses Delete |
      | presses Enter  |
      | pastes "x"     |

  @REQ-051
  Scenario: Typing between two read-only blocks creates a paragraph
    Given the document "gaps.adoc" contains:
      """
      ----
      one
      ----

      ----
      two
      ----
      """
    And the writer has opened "gaps.adoc"
    When the writer clicks the gap between the two read-only blocks
    And the writer types "Between."
    And the writer saves
    Then the document contains:
      """
      ----
      one
      ----

      Between.

      ----
      two
      ----
      """

  @REQ-006 @REQ-051
  Scenario Outline: Only a document that shows nothing but its title shows the hint M-04
    Given the document "index.adoc" contains <content>
    When the writer opens "index.adoc"
    Then the editor <hint>

    Examples:
      | content                | hint                    |
      | only a header          | shows the hint M-04     |
      | only a table           | shows no hint           |
      | only a list            | shows no hint           |
      | a header and a heading | shows no hint           |

  @REQ-052 @BR-20
  Scenario: Pasted lines become paragraphs and stay literal
    When the writer places the cursor at the end of "Second paragraph."
    And the writer pastes "\n*one*\n\n== two"
    And the writer saves
    Then the document ends with:
      """
      Second paragraph.

      ++*one*++

      {empty}== two
      """

  @REQ-053 @BR-18
  Scenario: An empty paragraph is not saved
    When the writer places the cursor at the end of "Second paragraph."
    And the writer presses Enter
    And the writer types "x"
    And the writer presses Backspace
    Then Save is disabled

  @REQ-055 @REQ-056 @BR-24
  Scenario: A paragraph becomes a heading
    When the writer places the cursor in "Second paragraph."
    And the writer opens the style menu
    Then "Heading 1" is enabled and "Heading 2" and "Heading 3" are disabled
    When the writer chooses "Heading 1"
    And the writer saves
    Then the document ends with:
      """
      == Second paragraph.
      """

  @REQ-055
  Scenario: A heading becomes a paragraph again
    Given the writer turned "Second paragraph." into "Heading 1"
    When the writer chooses "Normal text"
    Then the document is unchanged

  @REQ-080 @BR-29
  Scenario: Changing a heading's text keeps its old ID
    Given the document "sections.adoc" contains:
      """
      = Title

      == Getting started

      See <<_getting_started>>.
      """
    And the writer has opened "sections.adoc"
    When the writer changes the heading "Getting started" to "First steps"
    And the writer saves
    Then the document contains:
      """
      = Title

      [[_getting_started]]
      == First steps

      See <<_getting_started>>.
      """
    And Asciidoctor resolves the cross reference to the heading "First steps"

  @BR-29
  Scenario: A later heading of the same title keeps its ID
    Given the document "outputs.adoc" contains:
      """
      = T

      == Output

      One.

      == Output

      See <<_output_2>>.
      """
    And the writer has opened "outputs.adoc"
    When the writer turns the first "Output" into "Normal text"
    And the writer saves
    Then the document contains:
      """
      Output

      One.

      [[_output_2]]
      == Output
      """
    And Asciidoctor resolves the cross reference to the second heading "Output"

  @BR-29
  Scenario: A new heading that would take a later heading's ID is refused
    Given the document "intro.adoc" contains:
      """
      = T

      Output

      == Output
      """
    And the writer has opened "intro.adoc"
    When the writer places the cursor in the paragraph "Output"
    And the writer chooses "Heading 1"
    Then the editor shows hint M-19
    And the paragraph "Output" stays a paragraph

  @BR-29
  Scenario: A heading with an explicit ID gets no anchor line
    Given the document "explicit.adoc" contains:
      """
      [[start]]
      == Getting started
      """
    And the writer has opened "explicit.adoc"
    When the writer changes the heading "Getting started" to "First steps"
    And the writer saves
    Then the document contains:
      """
      [[start]]
      == First steps
      """

  @REQ-057
  Scenario: The document title stays read-only
    When the writer places the cursor in "Title"
    Then the style menu is disabled
    And typing "x" shows the hint M-05

  @REQ-062 @BR-28
  Scenario: Undo and redo cover structure edits, also after a save
    When the writer places the cursor after "First paragraph"
    And the writer presses Enter
    And the writer saves
    And the writer presses Ctrl+Z
    Then the editor shows "First paragraph goes on here." as one paragraph
    And the editor shows the indicator "Unsaved changes"
    When the writer presses Ctrl+Y
    Then Save is disabled

  @REQ-054 @BR-16
  Scenario: Two blocks with the same origin id are written as kept and new
    Given the editor document holds two paragraphs with the origin id of "Second paragraph."
    And the first reads "Second paragraph." and the second reads "Copy."
    When the editor writes the document back
    Then the line "Second paragraph." is unchanged
    And "Copy." is written as a new paragraph after it

  @REQ-048
  Scenario: Enter at the start of a paragraph inserts an empty paragraph before it
    When the writer places the cursor at the start of "Second paragraph."
    And the writer presses Enter
    Then the editor shows an empty paragraph before "Second paragraph."
    And "Second paragraph." is still a paragraph

  @REQ-048 @BR-16
  Scenario: Enter at the start of a heading keeps the heading
    Given the writer turned "Second paragraph." into "Heading 1"
    When the writer places the cursor at the start of "Second paragraph."
    And the writer presses Enter
    Then the editor shows an empty paragraph before the heading "Second paragraph."

  @REQ-049 @BR-17
  Scenario: Blocks separated by a hidden comment are not joined
    Given the document "comment.adoc" contains:
      """
      One.

      // a note for developers

      Two.
      """
    And the writer has opened "comment.adoc"
    When the writer places the cursor at the start of "Two."
    And the writer presses Backspace
    Then the document is unchanged
    When the writer selects from "One" to "Two"
    And the writer types "x"
    Then the document is unchanged
    And the editor shows the hint M-05

  @REQ-051 @BR-17
  Scenario: A paragraph typed after a hidden block goes before the next shown block
    Given the document "attr.adoc" contains:
      """
      ----
      one
      ----

      :product: Editor
      """
    And the writer has opened "attr.adoc"
    When the writer clicks after the last block
    And the writer types "End."
    And the writer saves
    Then the document contains:
      """
      ----
      one
      ----

      :product: Editor

      End.
      """

  @REQ-051 @BR-17
  Scenario: No new paragraph between blocks that touch
    Given the document "steps.adoc" contains:
      """
      . Add this line:
      +
      [source,asciidoc]
      ----
      include::attributes.adoc[]
      ----
      """
    And the writer has opened "steps.adoc"
    Then the editor offers no place to type between the list and the source block

  @REQ-052
  Scenario: Pasting lines in the middle of a paragraph
    When the writer places the cursor after "Second"
    And the writer pastes " one\ntwo"
    Then the editor shows the paragraphs "Second one" and "two paragraph."

  @REQ-083
  Scenario: Pasting more than 5,000 lines is refused
    When the writer pastes 5,001 lines into "Second paragraph."
    Then the document is unchanged
    And the editor shows M-21

  @REQ-055 @BR-16
  Scenario: A paragraph of two lines becomes a heading of one line
    When the writer places the cursor in "First paragraph"
    And the writer chooses "Heading 1"
    And the writer saves
    Then the document contains "== First paragraph goes on here."

  @REQ-056 @BR-24
  Scenario: Normal text is not offered when the next heading would skip a level
    Given the document "levels.adoc" contains:
      """
      = Title

      == One

      === Two
      """
    And the writer has opened "levels.adoc"
    When the writer places the cursor in "One"
    And the writer opens the style menu
    Then "Normal text" is disabled

  @REQ-049 @BR-24
  Scenario: A join that would make the next heading skip a level is refused
    Given the document "levels.adoc" contains:
      """
      = Title

      Intro.

      == One

      === Two
      """
    And the writer has opened "levels.adoc"
    When the writer places the cursor at the start of "One"
    And the writer presses Backspace
    Then the document is unchanged
    And the editor shows the hint M-05

  @REQ-049 @BR-18 @SUC-07
  Scenario: Heading metadata stays with its heading
    Given the document "meta.adoc" contains:
      """
      Intro.

      [.lead]
      // keep this
      == Getting started
      """
    And the writer has opened "meta.adoc"
    When the writer changes the heading "Getting started" to "First steps"
    And the writer saves
    Then the document contains:
      """
      Intro.

      [.lead]
      // keep this
      [[_getting_started]]
      == First steps
      """
    When the writer places the cursor at the start of "First steps"
    And the writer presses Backspace
    Then the editor shows the hint M-05
    When the writer selects all text of "First steps" and presses Delete
    Then the editor shows the hint M-05
    And the editor shows the heading "First steps"

  @BR-18
  Scenario: An emptied heading is not saved
    Given the writer turned "Second paragraph." into "Heading 1"
    And the writer saved
    When the writer selects all text of the heading and presses Delete
    And the writer saves
    Then the document does not contain "== "

  @REQ-057
  Scenario: A heading with closing markers stays read-only
    Given the document "closed.adoc" contains "== Closed ==" after a title
    And the writer has opened "closed.adoc"
    When the writer places the cursor in "Closed"
    Then typing "x" shows the hint M-05

  @REQ-057 @BR-29
  Scenario: A heading with an anchor line can change level but not become text
    Given the document "anchored.adoc" contains:
      """
      = Title

      == One

      [[_old]]
      == Two
      """
    And the writer has opened "anchored.adoc"
    When the writer places the cursor in "Two"
    And the writer opens the style menu
    Then "Heading 2" is enabled
    And "Normal text" is disabled

  @BR-29 @VR-16
  Scenario: A heading whose ID cannot be derived is read-only
    Given the document "attr-title.adoc" contains:
      """
      = Title
      :v: 1.0

      == Release {v}
      """
    And the writer has opened "attr-title.adoc"
    When the writer places the cursor in the heading
    Then typing "x" shows the hint M-05

  @VR-16
  Scenario: Derived section IDs agree with Asciidoctor
    Given every heading of the pinned corpus whose ID VR-16 derives with certainty
    Then the derived ID equals the ID Asciidoctor.js gives it

  @REQ-075 @BR-19
  Scenario: An edit that would not read back is refused
    Given an edit whose written source reads back as a different block structure
    When the writer makes that edit
    Then the document stays as it was before the edit
    And the editor shows the hint M-19

  @BR-28 @BR-16
  Scenario: Undo after a save changes only the lines the undo touches
    When the writer changes "Second paragraph." to "Second paragraph changed."
    And the writer saves
    And the writer presses Ctrl+Z
    And the writer saves
    Then the last save changed only the line "Second paragraph."

  @REQ-084
  Scenario: A paragraph larger than 64 KiB is read-only
    Given a document with one paragraph of 70 KiB
    When the writer opens it
    Then the paragraph is shown read-only

  @REQ-085 @BR-28
  Scenario: Undo keeps the last 200 edits
    When the writer makes 221 separate edits
    And the writer presses Ctrl+Z 221 times
    Then the first edit is still in the document
    And Undo is disabled
