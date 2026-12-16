@UC-04
Feature: Format text
  As a writer
  I want bold, italic, monospace and links
  So that my text looks the way I mean it

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Some *bold* words, see <<intro>> and
      https://example.com[the site].
      """
    And the writer has opened "index.adoc"

  @REQ-058 @BR-19
  Scenario: Making a word bold changes one line
    When the writer selects "words"
    And the writer presses Ctrl+B
    And the writer saves
    Then the document contains:
      """
      Some *bold* *words*, see <<intro>> and
      https://example.com[the site].
      """

  @REQ-058
  Scenario: Bold inside a word uses the unconstrained form
    When the writer selects "ord" in "words,"
    And the writer presses Ctrl+B
    And the writer saves
    Then the first line of the document is "Some *bold* w**ord**s, see <<intro>> and"

  @REQ-058 @BR-19
  Scenario: Removing formatting from a formatted word
    When the writer selects "bold"
    And the writer presses Ctrl+B
    And the writer saves
    Then the first line of the document is "Some bold words, see <<intro>> and"

  @BR-19
  Scenario: Editing text next to formatting keeps the formatting's bytes
    When the writer types " more" after "the site"
    And the writer saves
    Then the first line of the document is unchanged
    And the second line of the document is "https://example.com[the site more]."

  @REQ-059 @BR-21
  Scenario: Adding a link
    When the writer selects "words"
    And the writer presses Ctrl+K
    And the writer enters the web address "https://docs.example.com/x"
    And the writer confirms
    And the writer saves
    Then the first line of the document is "Some *bold* https://docs.example.com/x[words], see <<intro>> and"

  @REQ-059 @BR-21
  Scenario Outline: Invalid link input keeps the dialog open
    When the writer selects "words"
    And the writer presses Ctrl+K
    And the writer enters the web address "<address>"
    And the link text is "<text>"
    And the writer confirms
    Then the editor shows <message>
    And the document is unchanged

    Examples:
      | address            | text       | message |
      | ftp://example.com  | words      | M-15    |
      | example.com        | words      | M-15    |
      | https://example.com | wo*rds    | M-16    |

  @REQ-059 @BR-22
  Scenario: A link starts at the start of a word
    When the writer selects "ords" in "words,"
    And the writer presses Ctrl+K
    Then the selection is "words"

  @REQ-061 @BR-23
  Scenario: An inline atom is shown read-only and deleted as a whole
    Then the editor shows "<<intro>>" as a read-only piece
    When the writer places the cursor after "<<intro>>"
    And the writer presses Backspace
    And the writer saves
    Then the first line of the document is "Some *bold* words, see and"

  @REQ-061
  Scenario: Typing inside an inline atom is refused
    When the writer places the cursor inside "<<intro>>"
    And the writer types "x"
    Then the document is unchanged
    And the editor shows the hint M-05

  @BR-20
  Scenario: Typed markup stays text
    When the writer types " *not bold*" at the end of "the site."
    And the writer saves
    Then the rendered document shows "*not bold*" literally

  @REQ-075 @BR-19
  Scenario: A change that would not read back cannot be saved
    Given the canonical writer cannot express the writer's last change
    Then the editor shows M-19
    And Save is disabled
    When the writer presses Ctrl+Z
    Then Save is enabled or the document is unchanged
