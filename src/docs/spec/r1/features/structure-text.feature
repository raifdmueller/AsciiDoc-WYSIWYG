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
  Scenario: Pasting a copy of a paragraph writes a new paragraph
    When the writer copies the paragraph "Second paragraph."
    And the writer pastes it after "goes on here."
    And the writer saves
    Then the document contains "Second paragraph." twice
    And the lines of "---- code ----" are unchanged
