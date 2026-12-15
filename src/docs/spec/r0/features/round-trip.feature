@UC-01 @SUC-05
Feature: Round trip preserves the source
  As a developer
  I want the editor to change only what the writer changed
  So that diffs stay small and reviewable

  @BR-01 @REQ-012
  Scenario: Saving without changes writes nothing
    Given any document from the test corpus
    When the writer opens it
    Then the written-back source equals the original byte for byte
    And Save is disabled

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
  Scenario: A changed line keeps its leading whitespace
    Given the document contains a paragraph with the lines:
      """
      Text starts here
        and continues indented.
      """
    When the writer replaces "continues" with "goes on"
    Then the paragraph's second line is "  and goes on indented."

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
