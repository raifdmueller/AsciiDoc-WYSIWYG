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

  @BR-54 @REQ-171 @SUC-13
  Scenario Outline: A file with the developer's uncommitted change cannot become a draft
    Given the developer has <change> "guide.adoc"
    When the writer changes a paragraph and saves
    Then the editor shows M-47 and keeps the text as unsaved changes
    And "guide.adoc" still has the developer's bytes
    And the draft list is empty

    Examples:
      | change                         |
      | changed without staging        |
      | staged a change to             |

  @REQ-142 @SUC-03-R3
  Scenario: A draft shows when the document is opened again
    Given the writer saved a draft of "guide.adoc"
    When the writer opens "guide.adoc" in a new browser
    Then the editor shows the draft and the label "Draft"

  @REQ-144 @BR-46 @SUC-03-R3
  Scenario: A draft changed outside the editor is never overwritten
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer opens "guide.adoc"
    Then the editor shows the file as the developer left it and M-37
    And the draft list names "guide.adoc" as "changed-outside"

  @SM-04 @SUC-13
  Scenario: Saving a draft changed outside the editor makes it a draft again
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer opens "guide.adoc" and saves it without changes
    Then the draft list names "guide.adoc" as "saved"

  @SUC-13 @BR-46
  Scenario: A change on disk during editing leads to a merge
    Given the developer changed another paragraph of "guide.adoc" in the project folder
    When the writer changes a paragraph and saves
    Then the editor merges both changes and shows M-14
    And nothing was written

  @REQ-149 @SUC-15 @REQ-172
  Scenario: Discarding a draft restores the branch's version and keeps its pictures
    Given the writer saved a draft of "guide.adoc" with a new picture "images/new.png"
    When the writer discards the draft of "guide.adoc" and confirms M-39
    Then "guide.adoc" has the bytes of the branch again
    And the index is unchanged
    And "images/new.png" is listed under "Unused pictures"

  @REQ-172 @SUC-15
  Scenario: An unused picture can be discarded
    Given "images/new.png" is listed under "Unused pictures"
    When the writer discards "images/new.png"
    Then "images/new.png" is gone
    And the draft list is empty

  @SUC-15
  Scenario: A picture that a draft refers to cannot be discarded alone
    Given the writer saved a draft of "guide.adoc" with a new picture "images/new.png"
    When the editor asks to discard "images/new.png"
    Then the backend answers "409 PICTURE_IN_USE"
    And "images/new.png" is unchanged

  @SUC-15 @BR-46
  Scenario: Discarding keeps a file that changed outside the editor
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer discards the draft of "guide.adoc"
    Then "guide.adoc" keeps the developer's bytes
    And the draft list is empty

  @SUC-15
  Scenario: A discard from a stale list changes nothing
    Given the writer saved a draft of "guide.adoc" and the list shows it
    And the writer saved "guide.adoc" again in another tab
    When the writer discards the draft from the first list
    Then the backend answers "409 DRAFT_CHANGED"
    And "guide.adoc" keeps the bytes of the second save

  @SM-04 @SUC-14
  Scenario: A draft whose file is gone is missing and can be discarded
    Given the writer saved a draft of "guide.adoc"
    And the developer removed "guide.adoc" from the project folder
    Then the draft list names "guide.adoc" as "missing"
    When the writer discards the draft of "guide.adoc"
    Then the draft list is empty
    And no file was written

  @BR-55 @SUC-13
  Scenario: A save interrupted after the record leaves no false draft
    Given the backend stopped after recording a pending entry for "guide.adoc" and before writing the file
    When the backend starts again and the writer opens the draft list
    Then the draft list is empty
    And "guide.adoc" has the bytes of the branch
