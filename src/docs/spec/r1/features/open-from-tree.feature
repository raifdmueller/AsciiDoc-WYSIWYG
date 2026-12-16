@UC-06 @SUC-06
Feature: Open another document of the project
  As a writer
  I want to pick documents from a folder tree
  So that I can work on the whole documentation without knowing paths

  Background:
    Given the backend runs in Wiki mode for a project with the tracked files:
      | path                  |
      | README.adoc           |
      | docs/guide.adoc       |
      | docs/notes.txt        |
      | .github/hidden.adoc   |
    And the untracked file "docs/draft.adoc"
    And the writer has opened "README.adoc"

  @REQ-079 @BR-27
  Scenario: The tree lists tracked documents only
    When the writer presses Ctrl+O
    Then the tree shows "README.adoc" and "docs/guide.adoc"
    And the tree does not show "docs/notes.txt", ".github/hidden.adoc" or "docs/draft.adoc"

  @REQ-068
  Scenario: Filtering by name
    When the writer presses Ctrl+O
    And the writer types "GUI" into "Find a document"
    Then the tree shows only "docs/guide.adoc"

  @REQ-069 @REQ-070
  Scenario: Switching documents keeps unsaved text as a draft
    When the writer types "x" into the first paragraph
    And the writer opens "docs/guide.adoc" from the tree
    Then the editor shows "docs/guide.adoc"
    And the address bar names "docs/guide.adoc"
    When the writer goes back in the browser
    Then the editor offers "Restore unsaved changes"

  @REQ-068
  Scenario: Documents with drafts are marked
    Given a draft exists for "docs/guide.adoc"
    When the writer presses Ctrl+O
    Then "docs/guide.adoc" is marked "Unsaved changes"

  @REQ-071
  Scenario: Large projects show the first 10,000 documents
    Given the project contains 10,001 tracked documents
    When the writer presses Ctrl+O
    Then the tree shows 10,000 documents
    And the editor shows M-18

  @SUC-06
  Scenario: The document list needs the access token
    When a client requests the document list without a token
    Then the answer is 401 UNAUTHORIZED
