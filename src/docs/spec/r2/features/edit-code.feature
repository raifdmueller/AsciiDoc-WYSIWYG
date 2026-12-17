@UC-10
Feature: Edit code
  As a writer
  I want to fix code examples and commands as plain text
  So that small corrections do not need a developer

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Intro.

      [source,bash]
      ----
      ./gradlew build
      echo  "two  spaces"
      ----
      """
    And the writer has opened "index.adoc"

  @REQ-114 @C-14
  Scenario: A code block shows in monospace with its language
    Then the editor shows a code block labelled "bash" with the lines "./gradlew build" and 'echo  "two  spaces"'

  @REQ-114 @BR-40
  Scenario: Code is written exactly as typed
    When the writer places the cursor at the end of "./gradlew build"
    And the writer types " --info *.adoc"
    And the writer saves
    Then the saved document differs from the loaded one only in the line "./gradlew build --info *.adoc"

  @REQ-114
  Scenario: Enter and Tab insert a line and spaces
    When the writer places the cursor at the end of "./gradlew build"
    And the writer presses Enter
    And the writer presses Tab
    And the writer types "--offline"
    And the writer saves
    Then the document contains:
      """
      ./gradlew build
          --offline
      echo  "two  spaces"
      """

  @REQ-114
  Scenario: Formatting is not offered in code
    When the writer places the cursor in "./gradlew build"
    Then the toolbar buttons "Bold", "Italic", "Monospace" and "Link" are disabled

  @REQ-115 @BR-40
  Scenario: Changing the language rewrites only the style line
    When the writer places the cursor in "./gradlew build"
    And the writer chooses "PowerShell" in the code block's menu
    And the writer saves
    Then the saved document differs from the loaded one only in the line "[source,powershell]"

  @REQ-115
  Scenario: Insert a code block
    When the writer places the cursor in "Intro."
    And the writer chooses "Insert" > "Code"
    And the writer types "make"
    And the writer saves
    Then the document starts with:
      """
      Intro.

      ----
      make
      ----
      """

  @REQ-116 @BR-40
  Scenario: A line that would end the block is refused
    When the writer places the cursor at the end of "./gradlew build"
    And the writer presses Enter
    And the writer types "----"
    Then the editor shows M-23
    And the code block has the lines "./gradlew build" and 'echo  "two  spaces"'

  @BR-40 @C-14
  Scenario Outline: Code that Asciidoctor would change stays read-only
    Given the document "c.adoc" contains a code block <feature>
    When the writer opens "c.adoc"
    Then the code block is marked "not editable yet"

    Examples:
      | feature                                  |
      | with the attribute subs="attributes+"    |
      | with an include directive                |
      | larger than 64 KiB                       |

  @REQ-115 @BR-40
  Scenario: A literal block offers no language
    Given the document "lit.adoc" contains:
      """
      ....
      plain text
      ....
      """
    When the writer opens "lit.adoc"
    And the writer places the cursor in "plain text"
    Then the code block's menu offers no language
