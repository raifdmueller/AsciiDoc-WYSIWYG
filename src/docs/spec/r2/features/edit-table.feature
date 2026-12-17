@UC-08
Feature: Edit a table
  As a writer
  I want tables that behave as in Word
  So that I can keep tabular information up to date without markup

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Intro.

      .Prices
      [cols="2,1"]
      |===
      |Item |Price

      |Apple |1
      |Pear |2
      |===
      """
    And the writer has opened "index.adoc"

  @REQ-098 @C-12
  Scenario: A simple table shows as a table
    Then the editor shows a table titled "Prices" with the header row "Item", "Price"
    And the table has the body rows "Apple", "1" and "Pear", "2"

  @REQ-099 @BR-36
  Scenario: Editing a cell changes only its line
    When the writer places the cursor at the end of "Apple"
    And the writer types "s"
    And the writer saves
    Then the saved document differs from the loaded one only in the line "|Apples |1"

  @REQ-099 @BR-37
  Scenario: A typed bar stays text
    When the writer places the cursor at the end of "Pear"
    And the writer types " | ripe"
    And the writer saves
    Then the document contains the line "|Pear \| ripe |2"
    And Asciidoctor reads the table with 2 columns and 3 rows

  @REQ-099 @REQ-058
  Scenario: Cell text can be bold
    When the writer selects "Pear"
    And the writer presses Ctrl+B
    And the writer saves
    Then the document contains the line "|*Pear* |2"

  @REQ-099
  Scenario: Enter in a cell changes nothing
    When the writer places the cursor at the end of "Pear"
    And the writer presses Enter
    Then the document is unchanged

  @REQ-097
  Scenario: Tab moves to the next cell and adds a row at the end
    When the writer places the cursor in "2"
    And the writer presses Tab
    And the writer types "Plum"
    And the writer presses Tab
    And the writer types "3"
    And the writer saves
    Then the document contains:
      """
      |Pear |2
      |Plum |3
      |===
      """

  @REQ-100 @BR-36
  Scenario: Inserting a row keeps the table's layout
    When the writer places the cursor in "Apple"
    And the writer chooses "Table" > "Insert row below"
    And the writer saves
    Then the saved document differs from the loaded one only by the added line "| |"

  @REQ-100 @BR-36
  Scenario: A row in one-cell-per-line layout gets one line per cell
    Given the document "cells.adoc" contains:
      """
      [cols="2"]
      |===
      |A
      |B

      |1
      |2
      |===
      """
    When the writer opens "cells.adoc"
    And the writer places the cursor in "1"
    And the writer chooses "Table" > "Insert row below"
    And the writer types "3"
    And the writer saves
    Then the document is:
      """
      [cols="2"]
      |===
      |A
      |B

      |1
      |2

      |3
      |
      |===
      """

  @REQ-100 @BR-36
  Scenario: Inserting a column updates every row and the cols attribute
    When the writer places the cursor in "Item"
    And the writer chooses "Table" > "Insert column right"
    And the writer saves
    Then the document contains:
      """
      [cols="2,2,1"]
      |===
      |Item | |Price

      |Apple | |1
      |Pear | |2
      |===
      """

  @REQ-100 @BR-36
  Scenario: Deleting a column updates every row and the cols attribute
    When the writer places the cursor in "Price"
    And the writer chooses "Table" > "Delete column"
    And the writer saves
    Then the document contains:
      """
      [cols="1"]
      |===
      |Item

      |Apple
      |Pear
      |===
      """

  @REQ-100 @BR-36
  Scenario: Deleting the first body row keeps the implicit header
    When the writer places the cursor in "Apple"
    And the writer chooses "Table" > "Delete row"
    And the writer saves
    Then the document contains:
      """
      |===
      |Item |Price

      |Pear |2
      |===
      """
    And Asciidoctor reads the table with the header row "Item", "Price" and 1 body row

  @REQ-100
  Scenario: The menu protects the last row and the header row
    Given the writer has deleted the row "Apple"
    When the writer places the cursor in "Pear"
    Then the "Table" menu does not offer "Delete row"
    When the writer places the cursor in "Item"
    Then the "Table" menu does not offer "Insert row above" or "Delete row"

  @REQ-101
  Scenario: Insert a new table
    When the writer places the cursor in "Intro."
    And the writer chooses "Insert" > "Table"
    And the writer types "Name"
    And the writer saves
    Then the document starts with:
      """
      Intro.

      [%header]
      |===
      |Name | |
      | | |
      | | |
      |===
      """

  @REQ-101
  Scenario: Delete a table with its title
    When the writer places the cursor in "Apple"
    And the writer chooses "Table" > "Delete table"
    And the writer saves
    Then the document is:
      """
      Intro.
      """

  @BR-35 @C-12
  Scenario Outline: Tables outside the simple subset stay read-only
    Given the document "t.adoc" contains a table <feature>
    When the writer opens "t.adoc"
    Then the table is marked "not editable yet"

    Examples:
      | feature                         |
      | in CSV format                    |
      | with a cell spanning two columns |
      | with a cell in AsciiDoc style    |
      | with a comment line              |
      | with the footer option           |
      | with 501 cells                   |
      | with rows of different lengths   |

  @BR-35 @C-12
  Scenario: A cell the editor cannot read is locked, its neighbours are not
    Given the document "t.adoc" contains:
      """
      |===
      |Plain |See <<intro,the ((intro))>>
      |===
      """
    When the writer opens "t.adoc"
    Then the cell "Plain" is editable
    And the second cell is locked

  @BR-37
  Scenario: A word that looks like a cell specifier gets a space before the bar
    Given the document "t.adoc" contains:
      """
      |===
      |Apple|1
      |===
      """
    When the writer opens "t.adoc"
    And the writer places the cursor at the end of "Apple"
    And the writer types " b"
    And the writer saves
    Then the document contains the line "|Apple b |1"
    And Asciidoctor reads the cells "Apple b" and "1"

  @BR-37
  Scenario: A cell over several lines keeps its line breaks
    Given the document "t.adoc" contains:
      """
      [cols="1"]
      |===
      |First line of text
      second line of text
      |===
      """
    When the writer opens "t.adoc"
    And the writer places the cursor at the end of "second line"
    And the writer types " here"
    And the writer saves
    Then the saved document differs from the loaded one only in the line "second line here of text"

  @REQ-100 @BR-35
  Scenario: A table at its limit does not grow
    Given the document "big.adoc" contains a table of 10 columns and 50 rows
    When the writer opens "big.adoc"
    And the writer places the cursor in the last cell
    And the writer presses Tab
    Then the editor shows M-34
    And the document is unchanged

  @REQ-131
  Scenario: Pasting into a cell never adds rows or cells
    When the writer places the cursor at the end of "Pear"
    And the writer pastes two lines "one" and "two"
    Then the table has 2 columns and 3 rows
    And the cell reads "Pearone two"

  @REQ-102 @BR-28
  Scenario: Undo restores a deleted column
    When the writer places the cursor in "Price"
    And the writer chooses "Table" > "Delete column"
    And the writer presses Ctrl+Z
    Then the document is unchanged
