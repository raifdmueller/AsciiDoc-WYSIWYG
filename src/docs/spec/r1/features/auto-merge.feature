@SUC-08 @SUC-04
Feature: Merge changes of others on save
  As a writer
  I want my save to go through when someone changed other parts of the document
  So that I am not blocked by unrelated work and still see what I save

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
  Scenario: Changes in different blocks are merged and shown before saving
    Given a developer changed "Gamma." to "Gamma changed." and pushed it
    When the writer changes "Alpha." to "Alpha changed."
    And the writer saves
    Then the editor shows M-14
    And the editor shows "Alpha changed." and "Gamma changed."
    And the document has unsaved changes
    And the remote branch has no commit of the writer
    When the writer saves
    Then the editor shows "Saved"
    And the remote document contains:
      """
      Alpha changed.

      Beta.

      Gamma changed.
      """
    And the remote branch has the developer's commit followed by one commit of the writer

  @REQ-074
  Scenario: The text is read-only while the editor merges
    Given a developer changed "Gamma." to "Gamma changed." and pushed it
    And the merge takes a moment
    When the writer changes "Alpha." to "Alpha changed."
    And the writer saves
    Then while the editor merges, the text is read-only and the editor shows "Saving…"

  @REQ-072 @BR-28
  Scenario: A merge starts an empty undo history
    Given a developer changed "Gamma." to "Gamma changed." and pushed it
    When the writer changes "Alpha." to "Alpha changed."
    And the writer saves
    Then the editor shows M-14
    And Undo is disabled

  @REQ-073 @BR-26
  Scenario: Changes to the same block are a conflict
    Given a developer changed "Beta." to "Beta from dev." and pushed it
    When the writer changes "Beta." to "Beta from writer."
    And the writer saves
    Then the editor shows M-07
    And the remote document contains "Beta from dev."

  @REQ-072 @BR-26
  Scenario: Identical changes are taken once
    Given a developer changed "Beta." to "Beta!" and pushed it
    When the writer changes "Beta." to "Beta!"
    And the writer saves
    Then the editor shows M-14
    And the document has no unsaved changes
    And the remote branch has no commit of the writer

  @REQ-073 @BR-26
  Scenario: An insertion next to a changed block is a conflict
    Given a developer changed "Beta." to "Beta from dev." and pushed it
    When the writer inserts the paragraph "New." after "Beta."
    And the writer saves
    Then the editor shows M-07

  @REQ-073 @BR-26
  Scenario: Deleting a block next to a changed block is a conflict
    Given a developer changed "Gamma." to "Gamma from dev." and pushed it
    When the writer deletes the paragraph "Beta."
    And the writer saves
    Then the editor shows M-07

  @REQ-072 @BR-26
  Scenario: Deleting a block away from the other change is merged
    Given the document "index.adoc" also contains "Delta." after "Gamma."
    And a developer changed "Delta." to "Delta from dev." and pushed it
    When the writer deletes the paragraph "Alpha."
    And the writer saves
    Then the editor shows M-14
    And the editor shows "Beta.", "Gamma." and "Delta from dev." in this order

  @REQ-078
  Scenario: The conflict answer carries the latest version
    Given the file on disk differs from the writer's base revision
    And the working copy has no other uncommitted change
    When the editor saves
    Then the answer is 409 CHANGED_ON_DISK
    And the answer contains the content and revision of the file on disk

  @REQ-078 @REQ-073
  Scenario: No latest version while the working copy has other changes
    Given the file on disk differs from the writer's base revision
    And another tracked file has uncommitted changes
    When the editor saves
    Then the answer is 409 CHANGED_ON_DISK without "latest"
    And the editor shows M-07

  @REQ-073
  Scenario: A deleted document cannot be merged
    Given a developer deleted "index.adoc" and pushed it
    When the writer changes "Alpha." to "Alpha changed."
    And the writer saves
    Then the editor shows M-07

  @REQ-086 @REQ-073
  Scenario: Large documents are not merged
    Given the document "big.adoc" has 3 MiB
    And the writer has opened "big.adoc"
    And a developer changed its last paragraph and pushed it
    When the writer changes its first paragraph
    And the writer saves
    Then the answer carries no "latest"
    And the editor shows M-07

  @SUC-08
  Scenario: A latest version whose revision does not match is not merged
    Given the merge function gets a latest version whose content does not hash to its revision
    When it merges
    Then the merge fails

  @SUC-08 @BR-26
  Scenario: Identical paragraphs are merged into the right place
    Given the base "Same.\n\nSame.\n\nEnd."
    And ours changes the first "Same." to "First."
    And theirs changes the second "Same." to "Second."
    When the two versions are merged
    Then the result is "First.\n\nSecond.\n\nEnd."

  @SUC-08 @BR-26
  Scenario: A merge that would lose or duplicate a block fails
    Given the base "A.\n\nB.\n\nC."
    And ours deletes "B."
    And theirs inserts "X." after "C."
    When the two versions are merged
    Then the result is "A.\n\nC.\n\nX."
    And every block of the result reads as in base, ours or theirs, in order

  @BR-26
  Scenario: Merge invariant on the corpus
    Given every pair of non-overlapping random edits to a corpus document
    When the two edits are merged
    Then the merged document contains both edits
    And the block sequence equals the base with both sides' changes applied
