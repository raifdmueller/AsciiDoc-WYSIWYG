@UC-13
Feature: Save drafts in Git mode
  As a writer in Git mode
  I want Save to keep a draft in the project folder
  So that I can publish when I am ready and developers can see my work

  Background:
    Given the backend runs in Git mode for a project with "guide.adoc" and "intro.adoc"
    And the writer has opened "guide.adoc"

  @BR-45 @BR-59 @BR-61 @BR-64 @BR-63 @BR-98 @BR-99 @SUC-13
  Scenario: Save writes a draft and commits nothing
    When the writer changes a paragraph and saves
    Then the editor shows M-36
    And "guide.adoc" in the project folder has the written bytes
    And the branch, the index and the remote are unchanged
    And the draft list names "guide.adoc" as "saved"
    And the folder tree marks "guide.adoc" with a dot
    And there are no unsaved changes
    And the draft record lies under the Git directory, not in the working tree

  @BR-46 @SUC-13
  Scenario: The developer's own changes stay untouched
    Given the developer has staged a change to "intro.adoc" and changed "notes.txt"
    When the writer changes a paragraph and saves
    Then "intro.adoc" is still staged with the developer's change
    And "notes.txt" still has the developer's bytes

  @BR-54 @BR-86 @BR-104 @UC-13-3b @SUC-13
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

  @BR-58 @SUC-03-R3
  Scenario: A draft shows when the document is opened again
    Given the writer saved a draft of "guide.adoc"
    When the writer opens "guide.adoc" in a new browser
    Then the editor shows the draft and the label "Draft"

  @BR-46 @BR-60 @BR-110 @UC-13-1a @SUC-03-R3
  Scenario: A draft changed outside the editor is never overwritten
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer opens "guide.adoc"
    Then the editor shows the file as the developer left it and M-37
    And the draft list names "guide.adoc" as "changed-outside"
    And the publish dialog shows "guide.adoc" with its state and does not let the writer choose it

  @BR-45 @SM-04 @SUC-13
  Scenario: Saving a draft changed outside the editor makes it a draft again
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer opens "guide.adoc" and saves it without changes
    Then the draft list names "guide.adoc" as "saved"

  @BR-46 @UC-13-3a @SUC-13
  Scenario: A change on disk during editing leads to a merge
    Given the developer changed another paragraph of "guide.adoc" in the project folder
    When the writer changes a paragraph and saves
    Then the editor merges both changes and shows M-14
    And nothing was written

  @BR-65 @BR-87 @BR-95 @BR-105 @BR-107 @UC-13-6a @SUC-15
  Scenario: Discarding a draft restores the branch's version and keeps its pictures
    Given the writer saved a draft of "guide.adoc" with a new picture "images/new.png"
    When the writer discards the draft of "guide.adoc" and confirms M-39
    Then "guide.adoc" has the bytes of the branch again
    And the editor shows the branch's version of "guide.adoc"
    And the index is unchanged
    And "images/new.png" is listed under "Unused pictures"

  @BR-87 @UC-13-6c @SUC-15
  Scenario: An unused picture can be discarded
    Given "images/new.png" is listed under "Unused pictures"
    When the writer discards "images/new.png"
    Then "images/new.png" is gone
    And the draft list is empty

  @BR-65 @BR-106 @SUC-15
  Scenario: A picture that a draft refers to cannot be discarded alone
    Given the writer saved a draft of "guide.adoc" with a new picture "images/new.png"
    When the editor asks to discard "images/new.png"
    Then the backend answers "409 PICTURE_IN_USE"
    And the editor reloads the draft list
    And "images/new.png" is unchanged

  @BR-46 @UC-13-6a @SUC-15
  Scenario: Discarding keeps a file that changed outside the editor
    Given the writer saved a draft of "guide.adoc"
    And the developer changed "guide.adoc" in the project folder
    When the writer discards the draft of "guide.adoc"
    Then "guide.adoc" keeps the developer's bytes
    And the draft list is empty

  @BR-65 @BR-106 @SUC-15
  Scenario: A discard from a stale list changes nothing
    Given the writer saved a draft of "guide.adoc" and the list shows it
    And the writer saved "guide.adoc" again in another tab
    When the writer discards the draft from the first list
    Then the backend answers "409 DRAFT_CHANGED"
    And "guide.adoc" keeps the bytes of the second save

  @BR-45 @SM-04 @SUC-14
  Scenario: A draft whose file is gone is missing and can be discarded
    Given the writer saved a draft of "guide.adoc"
    And the developer removed "guide.adoc" from the project folder
    Then the draft list names "guide.adoc" as "missing"
    When the writer discards the draft of "guide.adoc"
    Then the draft list is empty
    And no file was written

  @BR-133 @SUC-15
  Scenario: A discard that fails keeps the list and shows M-49
    Given the draft list names "guide.adoc" as "saved"
    And the backend answers the discard with "500 INTERNAL"
    When the writer discards the draft of "guide.adoc" and confirms M-39
    Then the editor shows M-49
    And the draft list still names "guide.adoc"

  @BR-55 @BR-96 @SUC-13
  Scenario: A save interrupted after the record leaves no false draft
    Given the backend stopped after recording a pending entry for "guide.adoc" and before writing the file
    When the backend starts again and the writer opens the draft list
    Then the draft list is empty
    And "guide.adoc" has the bytes of the branch

  @BR-90 @BR-102 @BR-104 @UC-13-4a @SUC-13
  Scenario: A picture that cannot be stored writes nothing
    Given someone added "images/new.png" to the project folder after the writer inserted a new picture of that name
    When the writer saves
    Then the editor shows M-27 and keeps the text and the picture as unsaved changes
    And "guide.adoc" has the bytes it had before the save
    And the draft list is empty

  @BR-90 @BR-103 @BR-104 @UC-13-4b @SUC-13
  Scenario: A full disk writes nothing
    Given the project folder cannot take more bytes
    When the writer changes a paragraph and saves
    Then the editor shows M-09 and keeps the text as unsaved changes
    And "guide.adoc" has the bytes it had before the save
    And no picture or temporary file of the save is left behind

  @BR-100 @BR-104 @T-028
  Scenario: A draft record behind a link is never followed
    Given the draft record is a symbolic link to "notes.txt" in the working tree
    When the writer changes a paragraph and saves
    Then the editor shows M-10 and keeps the text as unsaved changes
    And "notes.txt" is unchanged

  @BR-101 @SUC-13
  Scenario: A draft record write that stops halfway leaves the old record
    Given the writer saved a draft of "guide.adoc"
    And the backend stops while it writes the record for a draft of "intro.adoc"
    When the backend starts again
    Then the draft record is valid and names "guide.adoc"
