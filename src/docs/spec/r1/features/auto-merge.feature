@SUC-08 @SUC-04
Feature: Merge changes of others on save
  As a writer
  I want my save to succeed when someone changed other parts of the document
  So that I am not blocked by unrelated work

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Alpha.

      Beta.

      Gamma.
      """
    And the writer has opened "index.adoc"

  @REQ-072 @REQ-078 @BR-26
  Scenario: Changes in different blocks are merged and saved
    Given a developer changed "Gamma." to "Gamma changed." and pushed it
    When the writer changes "Alpha." to "Alpha changed."
    And the writer saves
    Then the editor shows M-14
    And the remote document contains:
      """
      Alpha changed.

      Beta.

      Gamma changed.
      """
    And the remote branch has the developer's commit followed by one commit of the writer

  @REQ-073 @BR-26
  Scenario: Changes to the same block are a conflict
    Given a developer changed "Beta." to "Beta from dev." and pushed it
    When the writer changes "Beta." to "Beta from writer."
    And the writer saves
    Then the editor shows M-07
    And the remote document contains "Beta from dev."

  @BR-26
  Scenario: Identical changes are taken once
    Given a developer changed "Beta." to "Beta!" and pushed it
    When the writer changes "Beta." to "Beta!"
    And the writer saves
    Then the editor shows "Saved"
    And the remote branch has no commit of the writer

  @BR-26
  Scenario: An insertion next to a changed block is a conflict
    Given a developer changed "Beta." to "Beta from dev." and pushed it
    When the writer inserts the paragraph "New." after "Beta."
    And the writer saves
    Then the editor shows M-07

  @REQ-078
  Scenario: The conflict answer carries the latest version
    Given the file on disk differs from the writer's base revision
    When the editor saves
    Then the answer is 409 CHANGED_ON_DISK
    And the answer contains the content and revision of the file on disk

  @REQ-073
  Scenario: A deleted document cannot be merged
    Given a developer deleted "index.adoc" and pushed it
    When the writer changes "Alpha." to "Alpha changed."
    And the writer saves
    Then the editor shows M-07

  @BR-26
  Scenario: Merge invariant on the corpus
    Given every pair of non-overlapping random edits to a corpus document
    When the two edits are merged
    Then the merged document contains both edits
    And every block reads as in the version that changed it
