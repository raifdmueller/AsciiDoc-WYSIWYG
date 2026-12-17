@UC-05
Feature: Edit a list
  As a writer
  I want bulleted and numbered lists that behave as in Word
  So that I can write steps and enumerations

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Intro.

      - first
      - second
      ** nested
      """
    And the writer has opened "index.adoc"

  @REQ-064 @BR-25
  Scenario: Enter adds an item and keeps the list's markers
    When the writer places the cursor at the end of "second"
    And the writer presses Enter
    And the writer types "third"
    And the writer saves
    Then the document ends with:
      """
      - first
      - second
      - third
      ** nested
      """

  @REQ-065 @BR-25
  Scenario: Tab indents an item by one level
    When the writer places the cursor in "second"
    And the writer presses Tab
    And the writer saves
    Then the document ends with:
      """
      - first
      ** second
      *** nested
      """

  @REQ-065
  Scenario: Tab cannot skip a level
    When the writer places the cursor in "nested"
    And the writer presses Tab
    Then the document is unchanged

  @REQ-064
  Scenario: Enter in an empty top-level item ends the list
    When the writer places the cursor at the end of "nested"
    And the writer presses Enter
    And the writer presses Enter
    And the writer presses Enter
    And the writer types "After."
    And the writer saves
    Then the document ends with:
      """
      ** nested

      After.
      """

  @REQ-063 @REQ-066 @BR-25
  Scenario: A paragraph becomes a numbered list, kept apart from the bulleted list
    When the writer places the cursor in "Intro."
    And the writer chooses "Numbered list"
    And the writer saves
    Then the document contains:
      """
      . Intro.

      //-

      - first
      - second
      ** nested
      """

  @REQ-063
  Scenario: Bulleted list on an item turns it into a paragraph
    When the writer places the cursor in "first"
    And the writer chooses "Bulleted list"
    And the writer saves
    Then the document contains:
      """
      Intro.

      first

      - second
      ** nested
      """

  @REQ-067
  Scenario: Backspace at the start of a nested item outdents it
    When the writer places the cursor at the start of "nested"
    And the writer presses Backspace
    And the writer saves
    Then the document ends with "- nested"

  @REQ-066
  Scenario: Neighbouring lists of the same kind are joined
    Given the document "two.adoc" contains:
      """
      * a

      Between.

      * b
      """
    And the writer has opened "two.adoc"
    When the writer deletes the paragraph "Between."
    Then the editor shows one list with the items "a" and "b"

  @REQ-065 @BR-25
  Scenario: Shift+Tab at level 1 moves the nested items into a list after the paragraph
    When the writer places the cursor in "second"
    And the writer presses Shift+Tab
    And the writer saves
    Then the document ends with:
      """
      - first

      second

      - nested
      """

  @REQ-063 @BR-25
  Scenario: Numbered list on one item splits the list
    When the writer places the cursor in "second"
    And the writer chooses "Numbered list"
    And the writer saves
    Then the document ends with:
      """
      - first

      //-

      . second
      .. nested
      """

  @REQ-066 @BR-25
  Scenario: Lists that become the same kind are joined and lose their separator
    Given the document "sep.adoc" contains:
      """
      * a

      //-

      . b
      """
    And the writer has opened "sep.adoc"
    When the writer places the cursor in "b"
    And the writer chooses "Bulleted list"
    And the writer saves
    Then the document contains:
      """
      * a

      * b
      """

  @REQ-066
  Scenario: Lists separated by a comment stay apart
    Given the document "comment.adoc" contains:
      """
      * a

      // two lists on purpose

      * b
      """
    When the writer opens it
    Then the editor shows two lists

  @REQ-067 @REQ-049
  Scenario: Delete at the end of the last item joins the next paragraph into it
    Given the document "after.adoc" contains:
      """
      * a

      More.
      """
    And the writer has opened "after.adoc"
    When the writer places the cursor at the end of "a"
    And the writer presses Delete
    Then the editor shows one item "a More."

  @REQ-089
  Scenario: Screen readers get the list, its length and each item's level
    Then assistive technology sees one list with three items
    And "first" is item 1 of 2 at level 1
    And "second" is item 2 of 2 at level 1
    And "nested" is item 1 of 1 at level 2
    When the writer places the cursor at the start of "second"
    And the writer presses Tab
    Then "first" is item 1 of 1 at level 1
    And "second" is item 1 of 1 at level 2
    And "nested" is item 1 of 1 at level 3

  @C-10
  Scenario Outline: Lists outside the simple subset stay read-only
    Given a document with the list "<list>"
    When the writer opens it
    Then the list is shown read-only

    Examples:
      | list                  |
      | [square]\n* a         |
      | * [x] done            |
      | 1. explicit number    |
      | * a\n*** too deep     |
      | * a\n. mixed kind     |
      | ** starts deep        |
