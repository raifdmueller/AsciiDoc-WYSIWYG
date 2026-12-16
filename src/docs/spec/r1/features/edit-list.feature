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
      ** nested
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
