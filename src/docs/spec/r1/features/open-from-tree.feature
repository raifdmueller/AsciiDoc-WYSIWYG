@UC-06 @SUC-06
Feature: Open another document of the project
  As a writer
  I want to pick documents from a folder tree
  So that I can work on the whole documentation without knowing paths

  Background:
    Given the backend runs in Wiki mode for a project with the tracked files:
      | path                  | content          |
      | README.adoc           | Read me first.   |
      | docs/guide.adoc       | The guide.       |
      | docs/notes.txt        | Notes.           |
      | .github/hidden.adoc   | Hidden.          |
    And the untracked file "docs/draft.adoc"
    And the writer has opened "README.adoc"

  @REQ-079 @BR-27
  Scenario: The list holds tracked documents only
    When the editor requests the document list
    Then the list contains "README.adoc" and "docs/guide.adoc"
    And the list does not contain "docs/notes.txt", ".github/hidden.adoc" or "docs/draft.adoc"

  @REQ-068
  Scenario: The tree opens with folders collapsed
    When the writer presses Ctrl+O
    Then the tree shows the folder "docs" collapsed, then "README.adoc"
    When the writer opens the folder "docs"
    Then the tree shows "guide.adoc" inside "docs"

  @REQ-068
  Scenario: Filtering by name opens the matching folders
    When the writer presses Ctrl+O
    And the writer types "GUI" into "Find a document"
    Then the tree shows only "docs" with "guide.adoc" inside it

  @REQ-069 @REQ-070 @BR-30
  Scenario: Switching documents keeps unsaved text as a draft
    When the writer types "x" into the first paragraph
    And the writer opens "docs/guide.adoc" from the tree
    Then the editor shows "The guide."
    And the address bar names "docs/guide.adoc"
    When the writer goes back in the browser
    Then the editor offers "Restore unsaved changes"

  @REQ-069 @BR-30
  Scenario: The editor stays when the draft cannot be stored
    Given the browser refuses to store drafts
    When the writer types "x" into the first paragraph
    And the writer opens "docs/guide.adoc" from the tree
    Then the editor shows M-20
    And the editor still shows "Read me first." with "x"
    And the address bar names "README.adoc"

  @REQ-069
  Scenario: A document that cannot be loaded keeps the current one open
    Given "docs/guide.adoc" is not valid UTF-8
    When the writer opens "docs/guide.adoc" from the tree
    Then the editor shows M-11
    And the editor still shows "Read me first."
    And the address bar names "README.adoc"

  @REQ-069
  Scenario: A save that ends in a conflict keeps the writer on the document
    Given a save of "README.adoc" is running and will end in a conflict
    When the writer opens "docs/guide.adoc" from the tree
    Then the editor shows M-07
    And the editor still shows "README.adoc"

  @REQ-068
  Scenario: Documents with drafts are marked
    Given a draft exists for "docs/guide.adoc"
    When the writer presses Ctrl+O
    And the writer opens the folder "docs"
    Then "guide.adoc" is marked "Unsaved changes"

  @REQ-071
  Scenario: Large projects list the first 10,000 documents
    Given the project contains 10,001 tracked documents
    When the editor requests the document list
    Then the list contains 10,000 documents and "truncated" is true
    When the writer presses Ctrl+O
    Then the editor shows M-18

  @REQ-070
  Scenario: Paths are encoded in the address
    Given the tracked file "a&token=x#b%+.adoc"
    When the writer opens it from the tree
    Then the address fragment is "doc=a%26token%3Dx%23b%25%2B.adoc"
    And the editor does not reload

  @REQ-087
  Scenario: File names are shown as text
    Given the tracked files "<img src=x onerror=alert(1)>.adoc" and "__proto__/x.adoc"
    When the writer presses Ctrl+O
    Then the tree shows the name "<img src=x onerror=alert(1)>.adoc" as text
    And the tree shows the folder "__proto__"

  @BR-27
  Scenario: Paths that are not valid UTF-8 are not listed
    Given a tracked file whose name is not valid UTF-8
    When the editor requests the document list
    Then the list does not contain it

  @SUC-06
  Scenario: The document list needs the access token
    When a client requests the document list without a token
    Then the answer is 401 UNAUTHORIZED
