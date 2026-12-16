@UC-01 @SUC-04
Feature: Save in Wiki mode
  As a writer
  I want Save to store and share my change
  So that I never deal with Git

  Background:
    Given the backend runs in Wiki mode for a working copy with a remote branch
    And the writer has opened "guide.adoc"

  @BR-07 @REQ-016
  Scenario: Save commits and pushes the change
    When the writer changes a paragraph and selects Save
    Then the editor shows "Saved"
    And the remote branch has exactly one new commit
    And the commit changes only "guide.adoc"
    And the commit message is "Update guide.adoc"
    And the commit author is the identity configured in the working copy

  @REQ-024
  Scenario: A successful save deletes the draft
    When the writer changes a paragraph and selects Save
    And the editor shows "Saved"
    And the writer reloads the page
    Then the editor offers no draft

  @REQ-041
  Scenario: Repository hooks do not run
    Given the working copy has pre-commit and pre-push hooks that create a marker file
    When the writer changes a paragraph and selects Save
    Then the editor shows "Saved"
    And no marker file exists

  @REQ-039
  Scenario: A file name with pathspec characters commits only that file
    Given the working copy contains the documents "a.adoc", "b.adoc" and "*.adoc"
    And "a.adoc" and "b.adoc" have uncommitted changes
    When the writer changes a paragraph in "*.adoc" and selects Save
    Then the commit changes only "*.adoc"

  @REQ-014
  Scenario: Keyboard shortcut saves
    When the writer changes a paragraph and presses Ctrl+S
    Then the editor shows "Saved"
    And the browser's save dialog does not appear

  @REQ-011
  Scenario: Save is disabled without changes
    Then Save is disabled

  @REQ-015
  Scenario: Text is read-only while saving
    Given saving takes a while
    When the writer selects Save
    Then the editor shows "Saving…"
    And the text is read-only

  @BR-10
  Scenario: Remote changes to other files are taken over silently
    Given a developer pushed a change to "other.adoc"
    When the writer changes a paragraph and selects Save
    Then the editor shows "Saved"
    And the remote branch contains the developer's commit followed by the writer's commit

  @BR-10 @BR-08
  Scenario: Remote changes to the same document stop the save
    Given a developer pushed a change to "guide.adoc"
    When the writer changes a paragraph and selects Save
    Then the editor shows the message M-07
    And the writer's text is still in the editor
    And the working copy holds the developer's version of "guide.adoc"

  @BR-10
  Scenario: Changes on disk stop the save
    Given someone changed "guide.adoc" on disk after the writer opened it
    When the writer changes a paragraph and selects Save
    Then the editor shows the message M-07
    And the file on disk keeps the other person's change

  @REQ-018
  Scenario: The writer keeps a copy after a conflict
    Given the editor shows the message M-07
    When the writer selects "Keep a copy of my text"
    Then the browser downloads a file "guide.adoc" with the writer's version
    And the editor still shows the message M-07

  @REQ-019
  Scenario: The writer loads the latest version after a conflict
    Given the editor shows the message M-07
    When the writer selects "Load the latest version" and confirms
    Then the editor shows the latest version of "guide.adoc"
    And the document has no unsaved changes

  @BR-08 @REQ-034
  Scenario: A race with another push is retried once
    Given a developer pushes a change to "other.adoc" while the writer's save is running
    When the backend's push is rejected as outdated
    Then the backend retries the save once
    And the editor shows "Saved"

  @BR-08 @REQ-017
  Scenario: The remote is not reachable
    Given the remote repository is not reachable
    When the writer changes a paragraph and selects Save
    Then the editor shows the message M-08
    And the writer's text is still in the editor and editable
    And the working copy is unchanged

  @REQ-031
  Scenario: Two saves arriving together run one after the other
    Given two editor windows have opened "index.adoc"
    When both send a save at the same time
    Then the backend processes the saves in arrival order
    And the first save succeeds
    And the second editor window shows the message M-07, because its base revision is outdated

  @BR-08 @REQ-035
  Scenario: The remote refuses the change
    Given the remote branch is protected against pushes
    When the writer changes a paragraph and selects Save
    Then the editor shows the message M-09
    And the working copy is unchanged

  @BR-11
  Scenario: Unshared local commits block the save
    Given the working copy has a local commit missing on the remote branch
    When the writer changes a paragraph and selects Save
    Then the editor shows the message M-10
    And nothing is pushed

  @BR-11
  Scenario: Uncommitted changes in the document block the save
    Given "guide.adoc" has uncommitted changes that the writer loaded
    When the writer changes a paragraph and selects Save
    Then the editor shows the message M-10

  @BR-12
  Scenario: Repeating a save that already went through
    Given the writer's save reached the backend but the connection broke before the answer
    When the writer selects Save again
    Then the editor shows "Saved"
    And the remote branch has exactly one new commit

  @BR-06 @REQ-020
  Scenario: No Git words in Wiki mode
    When the writer goes through every screen, hint and message of the editor
    Then no visible text contains "Git", "commit", "push", "pull", "branch", "merge", "rebase", "checkout", "clone", "repository" or "HEAD"

  @REQ-013
  Scenario: Leaving with unsaved changes asks for confirmation
    Given the writer changed a paragraph without saving
    When the writer closes the browser tab
    Then the browser asks for confirmation
