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

  @REQ-010
  Scenario: Typing inside a paragraph changes its text
    When the writer types " More." at the end of "First paragraph."
    Then the editor shows an editable paragraph "First paragraph. More."
    And the editor shows the indicator "Unsaved changes"
    And Save is enabled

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

  @REQ-044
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

  @REQ-021 @REQ-022
  Scenario: Unsaved text survives reloading the page
    When the writer types " More." at the end of "First paragraph."
    And the writer reloads the page
    Then the editor offers "Restore unsaved changes" and "Discard"
    When the writer selects "Restore unsaved changes"
    Then the editor shows an editable paragraph "First paragraph. More."
    And the editor shows the indicator "Unsaved changes"

  @REQ-021 @REQ-022
  Scenario: Unsaved text survives a backend restart
    When the writer types " More." at the end of "First paragraph."
    And the backend restarts without "--port" and with a new access token
    And the writer opens the new editor URL for "index.adoc"
    Then the editor offers "Restore unsaved changes" and "Discard"

  @REQ-023
  Scenario: A draft for an outdated version is not applied
    Given a draft exists for "index.adoc" based on an older revision
    When the writer opens "index.adoc" and selects "Restore unsaved changes"
    Then the document is unchanged
    And the editor shows the message M-07 with the action "Keep a copy of my text"

  @REQ-024
  Scenario: Discarding a draft deletes it
    Given a draft exists for "index.adoc"
    When the writer opens "index.adoc" and selects "Discard"
    And the writer reloads the page
    Then the editor offers no draft
