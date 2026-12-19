@UC-01 @SUC-03 @SUC-05
Feature: Open a document
  As a writer
  I want to open a document and see it formatted
  So that I can edit it without seeing markup

  Background:
    Given the backend runs in Wiki mode for a project

  Scenario: Title, headings and plain paragraphs are shown formatted
    Given the document "index.adoc" contains:
      """
      = User Guide

      == Getting started

      Install the tool first.
      Then start it.
      """
    When the writer opens "index.adoc"
    Then the editor shows the document title "User Guide"
    And the editor shows a heading "Getting started" of level 1
    And the editor shows an editable paragraph "Install the tool first. Then start it."

  # Since R1 a simple list is editable (C-10); a checklist stays read-only.
  @REQ-002
  Scenario: Unsupported blocks are shown read-only
    Given the document "index.adoc" contains:
      """
      Intro text.

      * [x] first item
      * [ ] second item

      [source,java]
      ----
      class A {}
      ----
      """
    When the writer opens "index.adoc"
    Then the editor shows an editable paragraph "Intro text."
    And the editor shows 2 read-only blocks labelled "not editable yet"
    And the read-only blocks show their source text unchanged in a monospace box

  # Rewritten by R1 (#28, VR-14): supported formatting and inline atoms are editable.
  @REQ-002 @VR-14
  Scenario Outline: Paragraphs with formatting the editor reads are editable
    Given the document "index.adoc" contains the paragraph "<paragraph>"
    When the writer opens "index.adoc"
    Then the paragraph is shown editable as "<shown>"

    Examples:
      | paragraph                          | shown                              |
      | This is *important*.               | This is important.                 |
      | Use the `run` command.             | Use the run command.               |
      | See https://example.org for more.  | See https://example.org for more.  |
      | The value is {version}.            | The value is {version}.            |
      | See <<intro>>.                     | See <<intro>>.                     |
      | A footnote.footnote:[Details]      | A footnote.footnote:[Details]      |

  @REQ-002 @VR-14
  Scenario Outline: Paragraphs with other inline markup are read-only
    Given the document "index.adoc" contains the paragraph "<paragraph>"
    When the writer opens "index.adoc"
    Then the paragraph is shown read-only

    Examples:
      | paragraph                          |
      | Mail me at writer@example.org.     |
      | E = mc^2^ and #marked#             |
      | A lone * star                      |

  @REQ-001
  Scenario: Two-line section titles are shown as headings
    Given the document "index.adoc" contains:
      """
      Getting started
      ---------------

      Install the tool first.
      """
    When the writer opens "index.adoc"
    Then the editor shows a heading "Getting started"
    And the editor shows an editable paragraph "Install the tool first."

  @REQ-002
  Scenario: A single-line conditional is read-only
    Given the document "index.adoc" contains the paragraph "ifdef::backend-html5[Only in HTML.]"
    When the writer opens "index.adoc"
    Then the editor shows no editable paragraph

  @REQ-002
  Scenario: A man page is read-only as a whole
    Given the document "index.adoc" contains:
      """
      = tool(1)
      :doctype: manpage

      == NAME

      tool - does things
      """
    When the writer opens "index.adoc"
    Then the editor shows no editable paragraph

  @REQ-002 @SUC-05
  Scenario: A document in compatibility mode is read-only as a whole
    Given the document "index.adoc" contains:
      """
      User Guide
      ==========

      It is 'fine' here.
      """
    When the writer opens "index.adoc"
    Then the editor shows no editable paragraph

  @REQ-002 @SUC-05
  Scenario: A paragraph next to a preprocessor directive is read-only
    Given the document "index.adoc" contains:
      """
      Shown always.
      ifdef::backend-pdf[]
      Only in PDF.
      endif::[]
      """
    When the writer opens "index.adoc"
    Then the editor shows no editable paragraph

  @REQ-025
  Scenario: Without a document in the URL the editor asks for a path
    Given the editor URL names no document
    When the writer opens the editor URL
    Then the editor asks "Which document do you want to open?"
    When the writer enters "index.adoc" and selects Open
    Then the editor shows the document "index.adoc"

  @REQ-025
  Scenario: An unknown path in the path field is reported
    Given the editor URL names no document
    When the writer enters "missing.adoc" and selects Open
    Then the editor shows the message M-02
    And the editor still asks "Which document do you want to open?"

  @REQ-003
  Scenario: Comments and attribute entries are hidden
    Given the document "index.adoc" contains:
      """
      // internal note
      :experimental:

      Visible text.
      """
    When the writer opens "index.adoc"
    Then the editor shows only the paragraph "Visible text."

  # Replaced in R1 by structure-text.feature, "Only a document that shows nothing but its title
  # shows the hint M-04" (R1 _01-scope.adoc narrows REQ-006).
  @REQ-006
  Scenario: A document without plain paragraphs is read-only
    Given the document "index.adoc" contains only a table
    When the writer opens "index.adoc"
    Then the editor shows the hint M-04

  Scenario: The backend stops while the editor is open
    Given the editor URL names no document
    And the writer has opened the editor URL
    And the backend has stopped
    When the writer enters "index.adoc" and selects Open
    Then the editor shows the message M-01

  Scenario: The document does not exist
    When the writer opens "missing.adoc"
    Then the editor shows the message M-02

  Scenario: The access token is wrong
    When the writer opens "index.adoc" with a wrong token
    Then the editor shows the message M-03

  @BR-13
  Scenario: A document that is not UTF-8 cannot be opened
    Given the document "latin1.adoc" is encoded in ISO-8859-1 and contains "Größe"
    When the writer opens "latin1.adoc"
    Then the editor shows the message M-11
