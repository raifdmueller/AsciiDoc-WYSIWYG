@UC-11 @SUC-08
Feature: Choose between my version and theirs
  As a writer
  I want to decide per paragraph when someone changed the same text
  So that neither my work nor theirs is lost

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Alpha.

      Beta.

      Gamma.
      """
    And the writer has opened "index.adoc"
    And a developer changed "Alpha." to "Alpha dev." and "Gamma." to "Gamma dev." and pushed it
    And the writer changed "Alpha." to "Alpha mine." and "Beta." to "Beta mine."

  @REQ-117 @BR-41
  Scenario: Both versions of an overlapping block show side by side
    When the writer saves
    Then the editor shows M-24
    And the editor shows "Alpha mine." next to "Alpha dev."
    And "Use these versions" is disabled

  @REQ-118 @BR-41
  Scenario: The chosen versions are merged and shown before saving
    When the writer saves
    And the writer chooses "Take theirs" for "Alpha"
    And the writer chooses "Use these versions"
    Then the editor shows M-14
    And the editor shows "Alpha dev.", "Beta mine." and "Gamma dev."
    And the document has unsaved changes
    When the writer saves
    Then the remote document contains:
      """
      Alpha dev.

      Beta mine.

      Gamma dev.
      """

  @REQ-117
  Scenario: Keep mine for all
    When the writer saves
    And the writer chooses "Keep mine for all"
    And the writer chooses "Use these versions"
    Then the editor shows "Alpha mine.", "Beta mine." and "Gamma dev."

  @REQ-117 @BR-41
  Scenario: The writer can keep a copy before choosing theirs
    When the writer saves
    And the writer chooses "Keep a copy of my text"
    Then the editor offers the writer's version "Alpha mine." and "Beta mine." as a copy

  @SUC-08 @BR-41
  Scenario: A conflict inside a box covers the whole box
    Given the document "box.adoc" contains:
      """
      ****
      One.

      Two.
      ****
      """
    And the writer has opened "box.adoc"
    And a developer changed "One." to "One dev." and pushed it
    And the writer changed "Two." to "Two mine."
    When the writer saves
    Then the editor shows M-14
    When the writer saves again after the developer changed "Two." to "Two dev."
    Then the editor shows one conflict covering the whole box

  @REQ-119
  Scenario: Cancel returns to the conflict message
    When the writer saves
    And the writer cancels the choice
    Then the editor shows M-07 with "Keep a copy of my text" and "Load the latest version"

  @REQ-119
  Scenario: Too many conflicts fall back to the conflict message
    Given a document of 101 paragraphs "P1." to "P101."
    And a developer changed every odd paragraph "Pn." to "Pn dev." and pushed it
    And the writer changed every odd paragraph "Pn." to "Pn mine."
    When the writer saves
    Then the editor shows M-07

  @REQ-117
  Scenario: An overlapping table shows as a table on both sides
    Given both sides changed a cell of the same table
    When the writer saves
    Then the editor shows both versions of the table as tables
