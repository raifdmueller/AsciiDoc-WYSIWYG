@UC-01 @SUC-05
Feature: Round trip preserves the source
  As a developer
  I want the editor to change only what the writer changed
  So that diffs stay small and reviewable

  @BR-01 @REQ-012
  Scenario: Saving without changes writes nothing
    Given a document of the pinned corpus
    When the editor writes every editable paragraph back with its unchanged text
    Then the written-back source equals the original byte for byte

  @BR-01
  Scenario: Typing and reverting leaves the document unchanged
    Given the document contains the paragraph "Hello world."
    When the writer types " again" at the end of the paragraph
    And the writer deletes " again"
    Then the document has no unsaved changes

  @BR-02 @BR-03
  Scenario: Editing one paragraph changes only its lines
    Given the document contains:
      """
      = Guide
      :toc:

      First paragraph.

      [NOTE]
      Keep this note.

      Second paragraph.
      """
    When the writer changes "Second paragraph." to "Second paragraph, revised."
    Then the written-back source differs from the original only in line 9
    And line 9 is "Second paragraph, revised."

  @BR-05
  Scenario Outline: Line breaks within an edited paragraph stay stable
    Given the document contains a paragraph with the lines:
      """
      The first sentence.
      The second sentence.
      The third sentence.
      """
    When the writer <edit>
    Then the paragraph's lines are:
      """
      <result>
      """

    Examples:
      | edit                                                  | result                                                                  |
      | replaces "second" with "next"                         | The first sentence.\nThe next sentence.\nThe third sentence.            |
      | inserts " More." after "The first sentence."           | The first sentence. More.\nThe second sentence.\nThe third sentence.    |
      | deletes "The second sentence. "                        | The first sentence.\nThe third sentence.                                |

  @BR-05
  Scenario: Repeated words leave the most lines unchanged
    Given the document contains a paragraph with the lines:
      """
      The first sentence.
      The second sentence.
      The third sentence.
      """
    When the writer deletes "The second sentence. "
    Then the paragraph's lines are:
      """
      The first sentence.
      The third sentence.
      """
    And the first and the last line are byte-identical to the original

  @BR-05
  Scenario: Whitespace between words is not content
    Given the document contains the paragraph "Hello world."
    When the writer adds a second space between "Hello" and "world."
    Then the document has no unsaved changes

  @VR-11
  Scenario: Every written line is protected, not only the first
    Given the document contains a paragraph with the lines:
      """
      Alpha beta.
      Gamma delta.
      """
    When the writer replaces "Gamma" with "-"
    Then the paragraph's second line is "{empty}- delta."

  @BR-04 @REQ-007
  Scenario Outline: Typed markup characters stay literal
    Given the document contains the paragraph "Plain text."
    When the writer replaces the paragraph text with "<typed>"
    And the document is saved and rendered with Asciidoctor
    Then the rendered paragraph text is "<typed>"
    And reopening the document shows an editable paragraph "<typed>"

    Examples:
      | typed                          |
      | Use *stars* and _underscores_. |
      | Price: 5 # per unit ^2 ~3      |
      | Write {name} and [x] here.     |
      | Visit https://example.org now. |
      | a < b > c & d                  |
      | Path C:\temp\file              |
      | == Not a heading               |
      | * Not a list                   |
      | NOTE: not an admonition        |
      | // not a comment               |
      | include::other.adoc[]          |
      | Ends with a plus +             |

  @BR-04 @VR-11
  Scenario Outline: Escapes are readable and touch only words with markup characters
    Given the document contains the paragraph "Plain text."
    When the writer replaces the paragraph text with "<typed>"
    And the document is saved
    Then the paragraph's source is "<source>"

    Examples:
      | typed               | source                      |
      | Use *stars* here.   | Use ++*stars*++ here.       |
      | 1+1 is two.         | 1{plus}1 is two.            |
      | C++ rocks.          | C{plus}{plus} rocks.        |
      | * Not a list        | ++*++ Not a list            |
      | == Not a heading    | {empty}== Not a heading     |

  @BR-09
  Scenario: An emptied paragraph is removed
    Given the document contains:
      """
      First.

      Second.

      Third.
      """
    When the writer deletes all text of the paragraph "Second."
    Then the written-back source is:
      """
      First.

      Third.
      """

  @BR-09
  Scenario: An emptied last paragraph takes the blank line before it
    Given the document contains:
      """
      First.

      Last.
      """
    When the writer deletes all text of the paragraph "Last."
    Then the written-back source is "First." followed by the original line ending

  @BR-13
  Scenario Outline: File conventions are kept
    Given a document with <convention>
    When the writer edits a paragraph
    Then the written-back source still has <convention>

    Examples:
      | convention                 |
      | CRLF line endings          |
      | LF line endings            |
      | a UTF-8 byte order mark    |
      | no final newline           |

  @BR-03
  Scenario: Unsupported constructs survive edits elsewhere
    Given the document contains a conditional block, an include, a table and a list
    When the writer edits a paragraph outside these constructs
    Then the source of the conditional block, the include, the table and the list is unchanged
