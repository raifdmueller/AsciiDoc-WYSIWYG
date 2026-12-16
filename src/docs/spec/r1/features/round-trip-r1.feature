@SUC-07
Feature: Round trip preserves the source in R1
  As a developer
  I want structural and formatting edits to change only nearby lines
  So that I can review writer changes like my own

  @BR-01 @C-10
  Scenario: Every corpus document reads and writes back unchanged
    Given every document of the pinned corpus
    When the editor reads it with the R1 subset and writes it back without edits
    Then the written source is byte-identical to the file

  @VR-14
  Scenario: The inline reader agrees with Asciidoctor
    Given every paragraph, heading and list item of the pinned corpus that the inline reader accepts
    When Asciidoctor.js renders it
    Then the rendered runs equal the reader's runs

  @BR-16
  Scenario: Random structural edits stay local and correct
    Given random splits, joins, insertions and deletions on every corpus document
    When the editor writes them back
    Then the classifier and Asciidoctor read the expected blocks
    And every line outside the changed regions is byte-identical

  @BR-19 @VR-15
  Scenario: Random formatting edits render as shown
    Given random formatting edits on every editable corpus paragraph
    When the editor writes them back
    Then Asciidoctor renders the expected runs

  @VR-15
  Scenario: The canonical writer survives fuzzing
    Given 5,000 random run sequences with markup characters, nested marks and links
    When the canonical writer writes each sequence it accepts
    Then Asciidoctor renders exactly that sequence

  @BR-02
  Scenario: Text-only edits are byte-identical to R0
    Given random word edits on plain corpus paragraphs
    When R0 and R1 write them back
    Then both results are byte-identical
