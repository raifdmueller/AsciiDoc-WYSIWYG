Feature: Fixes from the R1 backlog
  As a writer
  I want the small surprises of R1 removed
  So that the editor behaves consistently

  @REQ-120 @VR-17
  Scenario: A plus sign between words keeps a list editable
    Given the document "index.adoc" contains:
      """
      * Press Shift+Tab.
      * Done.
      """
    When the writer opens "index.adoc"
    Then the list is editable

  @REQ-121
  Scenario: Input while saving does not reach the screen
    Given the writer has opened a document and changed it
    When the writer saves and the save is still running
    And a key press reaches the editor
    Then the editor shows the text as it was when the save started

  @REQ-122
  Scenario: A refused Back keeps the browser history
    Given the writer opened "a.adoc" and then "b.adoc" from the folder tree
    And the draft store is full and "b.adoc" has unsaved changes
    When the writer presses the browser's Back button
    Then the editor shows M-20
    And the browser history still holds "a.adoc" before "b.adoc"

  @REQ-123
  Scenario: A draft that cannot be stored after a merge gives a warning
    Given the draft store is full
    When a merge succeeds after a save
    Then the editor shows M-20 with "Keep a copy of my text"

  @REQ-124
  Scenario: A link with an unusual target is marked
    Given the document "index.adoc" contains "See link:javascript:alert(1)[this]."
    When the writer opens "index.adoc"
    Then the link "this" has a warning icon
    And its tooltip shows "javascript:alert(1)"

  @REQ-132
  Scenario: No paragraph can be typed between blocks of one list
    Given the document "steps.adoc" contains:
      """
      . Step one
      +
      --
      inside
      --

      . Step two
      """
    When the writer opens "steps.adoc"
    Then the editor offers no place to type between "inside" and "Step two"

  @REQ-133
  Scenario: A Markdown-style quote stays read-only
    Given the document "q.adoc" contains:
      """
      > quoted text
      """
    When the writer opens "q.adoc"
    Then the block "quoted text" is read-only
