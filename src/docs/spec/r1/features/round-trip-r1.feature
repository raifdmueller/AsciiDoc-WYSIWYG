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

  @BR-16 @BR-25 @BR-29
  Scenario: Random heading, list kind and hidden-block edits stay local and correct
    Given random heading conversions, heading text edits, list kind changes and edits next to hidden blocks on every corpus document
    When the editor writes them back
    Then the classifier and Asciidoctor read the expected blocks and section IDs
    And every hidden and read-only block is byte-identical and in its place

  @BR-16
  Scenario: Changed lines stay within the budget
    Given the random structural edits of the corpus simulation
    When the editor writes them back
    Then a split changes at most 3 lines, a join at most 2, an insertion at most 2 and a deletion at most 9

  @REQ-082
  Scenario: Keystrokes stay fast in a large document
    Given a 1 MiB document built from corpus paragraphs, headings and lists
    When the writer types 1,000 characters at random editable places
    Then the median time from keystroke to updated display is at most 50 ms
    And the 99th percentile is at most 200 ms

  @VR-14
  Scenario: The inline reader runs in linear time
    Given paragraphs of up to 64 KiB built from repeated markup openers such as "*a ", "_a ", "`a " and "[["
    When the inline reader reads them
    Then each read takes at most 100 ms
