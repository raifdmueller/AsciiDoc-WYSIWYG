@UC-13 @BR-45 @BR-46
Feature: Save drafts in Git mode
  As a writer in Git mode
  I want Save to keep a draft in the project folder
  So that I can publish when I am ready and developers can see my work

  Background:
    Given the backend runs in Git mode for a project with "guide.adoc" and "intro.adoc"
    And the writer has opened "guide.adoc"

  @REQ-145 @SUC-13
  Scenario: Save writes a draft and commits nothing
    When the writer changes a paragraph and saves
    Then the editor shows M-36
    And "guide.adoc" in the project folder has the written bytes
    And the branch, the index and the remote are unchanged
    And the draft list names "guide.adoc" as "saved"

  @SUC-13 @BR-47
  Scenario: The developer's own changes stay untouched
    Given the developer has staged a change to "intro.adoc" and changed "notes.txt"
    When the writer changes a paragraph and saves
    Then "intro.adoc" is still staged with the developer's change
    And "notes.txt" still has the developer's bytes

  @REQ-142 @SUC-03
  Scenario: A draft shows when the document is opened again
    Given the writer saved a draft of "guide.adoc"
    When the writer opens "guide.adoc" in a new browser
    Then the editor shows the draft and the label "Draft"

  @REQ-144 @BR-46
  Scenario: A draft changed outside the editor is never overwritten
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer opens "guide.adoc"
    Then the editor shows the file as the developer left it and M-37
    And the draft list names "guide.adoc" as "changed-outside"

  @SUC-13 @BR-46
  Scenario: A change on disk during editing leads to a merge
    Given the developer changed another paragraph of "guide.adoc" in the project folder
    When the writer changes a paragraph and saves
    Then the editor merges both changes and shows M-14
    And nothing was written

  @REQ-149 @SUC-15
  Scenario: Discarding a draft restores the branch's version
    Given the writer saved a draft of "guide.adoc" with a new picture "images/new.png"
    When the writer discards the draft of "guide.adoc" and confirms M-39
    Then "guide.adoc" has the bytes of the branch again
    And "images/new.png" is gone
    And the draft list is empty

  @SUC-15 @BR-46
  Scenario: Discarding keeps a file that changed outside the editor
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer discards the draft of "guide.adoc"
    Then "guide.adoc" keeps the developer's bytes
    And the draft list is empty
