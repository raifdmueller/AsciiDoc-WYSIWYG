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
    When the writer places the cursor after "and"
    And the writer presses Ctrl+K
    And the writer enters the link text "<text>" and the web address "<address>"
    And the writer confirms
    Then the editor shows <message>
    And the dialog stays open
    And the document is unchanged

    Examples:
      | address                   | text   | message |
      | ftp://example.com         | words  | M-15    |
      | example.com               | words  | M-15    |
      | https://example.com/{a}   | words  | M-15    |
      | https://example.com/*x*/y | words  | M-15    |
      | https://example.com       | wo*rds | M-16    |

  @REQ-059 @VR-12 @VR-15
  Scenario: Underscores in a new web address are percent-encoded
    When the writer selects "words"
    And the writer presses Ctrl+K
    And the writer enters the web address "https://example.com/_x_/y"
    And the writer confirms
    And the writer saves
    Then the first line of the document is "Some *bold* https://example.com/%5Fx%5F/y[words], see <<intro>> and"

  @REQ-059 @BR-22
  Scenario: A link removes other formatting from its text
    When the writer selects "bold words"
    And the writer presses Ctrl+K
    And the writer enters the web address "https://docs.example.com/x"
    And the writer confirms
    And the writer saves
    Then the first line of the document is "Some https://docs.example.com/x[bold words], see <<intro>> and"

  @REQ-059 @BR-22
  Scenario: Link is disabled for a selection with an inline atom
    When the writer selects "see <<intro>>"
    Then Link is disabled

  @REQ-058 @BR-22
  Scenario: Formatting is disabled inside link text
    When the writer places the cursor in "the site"
    Then Bold, Italic and Monospace are disabled

  @REQ-059 @BR-22
  Scenario: Markup characters cannot be typed into link text
    When the writer types "*" after "the"
    Then the document is unchanged
    And the editor shows the hint M-16

  @REQ-059
  Scenario: Removing a link keeps its text
    When the writer places the cursor in "the site"
    And the writer presses Ctrl+K
    And the writer chooses "Remove link"
    And the writer saves
    Then the second line of the document is "the site."

  @REQ-081 @BR-21
  Scenario: A link target is never navigable
    Given the document "links.adoc" contains "See link:javascript:alert(1)[this] and https://example.com[that]."
    And the writer has opened "links.adoc"
    Then the editor page contains no element with an "href", "src" or "action" taken from the document
    And "this" shows the tooltip "javascript:alert(1)" as text

  @REQ-060 @BR-23
  Scenario: Bold around an inline atom
    When the writer selects "see <<intro>>"
    And the writer presses Ctrl+B
    And the writer saves
    Then the first line of the document is "Some *bold* words, *see <<intro>>* and"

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

  @BR-19 @VR-14
  Scenario: Writer fuzz set
    Given the writer fuzz set of random mark edits on corpus paragraphs
    When each edit is written canonically
    Then every accepted edit reads back in Asciidoctor.js as the editor shows it
    And every other edit is refused

  @REQ-076
  Scenario: The toolbar names every control with its shortcut
    Then the toolbar shows Open, Save, Undo, Redo, the style menu, Bold, Italic, Monospace, Link, Bulleted list and Numbered list
    And the tooltip of Bold is "Bold (Ctrl+B)"
    When the writer places the cursor in "bold"
    Then Bold shows as active

  @REQ-077
  Scenario: Controls are disabled in read-only parts
    Given the document "code.adoc" contains a code block
    And the writer has opened "code.adoc"
    When the writer places the cursor in the code block
    Then the style menu, Bold, Italic, Monospace, Link, Bulleted list and Numbered list are disabled

  @REQ-088
  Scenario Outline: Shortcuts do not trigger the browser's own action
    When the writer presses <key> in the editor
    Then the browser's own action for <key> does not happen

    Examples:
      | key    |
      | Ctrl+K |
      | Ctrl+O |
      | Ctrl+S |
