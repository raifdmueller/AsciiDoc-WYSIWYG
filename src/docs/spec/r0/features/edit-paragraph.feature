@UC-01
Feature: Edit the text of a paragraph
  As a writer
  I want to change the text of a paragraph
  So that I can fix and improve the document without breaking its structure

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      First paragraph.

      ----
      code
      ----

      Second paragraph.
      """
    And the writer has opened "index.adoc"

  Scenario: Typing inside a paragraph changes its text
    When the writer types " More." at the end of "First paragraph."
    Then the editor shows an editable paragraph "First paragraph. More."
    And the editor shows the indicator "Unsaved changes"

  @REQ-004
  Scenario: Typing into a read-only block is ignored
    When the writer clicks the read-only block
    And the writer types "x"
    Then the document is unchanged
    And the editor shows the hint M-05

  @REQ-004
  Scenario Outline: Changes across several blocks are ignored
    When the writer selects from "First" to "Second"
    And the writer <action>
    Then the document is unchanged
    And the editor shows the hint M-05

    Examples:
      | action             |
      | types "x"          |
      | presses Delete     |
      | pastes "x"         |

  @REQ-005
  Scenario: Enter does not split a paragraph
    When the writer places the cursor after "First"
    And the writer presses Enter
    Then the document is unchanged
    And the editor shows the hint M-06

  @REQ-005
  Scenario Outline: Paragraphs are not merged at their boundaries
    When the writer places the cursor at the <position> of "<paragraph>"
    And the writer presses <key>
    Then the document is unchanged

    Examples:
      | position | paragraph         | key       |
      | start    | Second paragraph. | Backspace |
      | end      | First paragraph.  | Delete    |

  @REQ-008
  Scenario: Pasted text arrives as plain text in one paragraph
    Given the clipboard holds formatted text with two lines "Bold line" and "Next line"
    When the writer pastes at the end of "First paragraph."
    Then the editor shows an editable paragraph "First paragraph.Bold line Next line"
    And the paragraph has no formatting

  @REQ-009
  Scenario: Dropped content is ignored
    When the writer drops the text "dropped" onto "First paragraph."
    Then the document is unchanged
