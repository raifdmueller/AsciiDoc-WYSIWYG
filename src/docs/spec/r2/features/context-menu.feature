Feature: A context menu for blocks
  As a writer
  I want the commands for a block where I click
  So that I do not have to search the toolbar

  Background:
    Given the backend runs in Wiki mode for a project
    And the writer has opened a document with a box, a table and a picture

  @REQ-139 @REQ-100
  Scenario: The context menu of a table cell offers row and column commands
    When the writer right-clicks a cell
    Then a menu offers inserting and deleting rows and columns
    And choosing "Insert row below" adds a row below that cell

  @REQ-139
  Scenario: The context menu opens from the keyboard
    Given the cursor is in a table cell
    When the writer presses Shift+F10
    Then the context menu opens with focus on its first item
    And Escape closes it and the writer types on where the cursor was

  @REQ-139 @REQ-095
  Scenario: A box's menu offers the block's styles and the box's kinds
    When the writer right-clicks a paragraph in a note
    Then the menu shows a "Style" group with "Normal text" checked
    And a "Box" group with "Note" checked
    And choosing "Tip" in the "Box" group turns the note into a tip

  @REQ-139 @REQ-104
  Scenario: A picture's menu edits and removes the picture
    When the writer right-clicks a picture
    Then the menu offers "Edit picture…" and "Remove picture"
    And "Edit picture…" opens the picture dialog
    And "Remove picture" removes the picture from the document
