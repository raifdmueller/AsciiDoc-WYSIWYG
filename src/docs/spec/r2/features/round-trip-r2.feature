@SUC-09
Feature: Round trip preserves the source in R2
  As a developer
  I want box, table, image and code edits to change only nearby lines
  So that I can review writer changes like my own

  @BR-01 @C-11 @C-12 @C-13 @C-14
  Scenario: Every corpus document reads and writes back unchanged with the R2 subset
    Given every document of the pinned corpus
    When the editor reads it with the R2 subset and writes it back without edits
    Then the written source is byte-identical to the file

  @C-11 @C-12
  Scenario: The reader agrees with Asciidoctor on boxes and tables
    Given every box and simple table of the pinned corpus
    When Asciidoctor.js reads the document
    Then it finds the same boxes with the same blocks, and the same rows and cells with the same texts

  @BR-33
  Scenario: Random edits inside boxes stay local and correct
    Given random splits, joins, insertions and deletions inside every editable corpus box
    When the editor writes them back
    Then Asciidoctor reads the expected boxes and blocks
    And every line outside the changed regions is byte-identical

  @BR-36 @BR-37
  Scenario: Random table edits stay local and correct
    Given random cell edits, row and column inserts and deletes on every simple corpus table
    When the editor writes them back
    Then Asciidoctor reads the expected grid
    And only the lines BR-36 names differ

  @BR-40
  Scenario: Random code edits are written byte for byte
    Given random line edits on every editable corpus code block
    When the editor writes them back
    Then Asciidoctor reads exactly the edited code text

  @BR-39
  Scenario: Random description edits keep the other image attributes
    Given random description and title edits on every corpus block image
    When the editor writes them back
    Then Asciidoctor reads the new alt text and title and the old other attributes

  @REQ-135 @BR-33 @BR-36
  Scenario: Random command sequences keep the document readable
    Given random sequences of typing, box, table, code and image commands, undo and redo on every corpus document
    When the editor writes the document after every step
    Then fences pair up and nest at most two levels
    And the source reads back as the editor shows it, and Asciidoctor agrees
