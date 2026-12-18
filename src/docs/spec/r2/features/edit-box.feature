@UC-07
Feature: Write inside boxes
  As a writer
  I want to edit notes, warnings, sidebars and examples like Confluence panels
  So that highlighted text is as easy to change as any paragraph

  Background:
    Given the backend runs in Wiki mode for a project
    And the document "index.adoc" contains:
      """
      Intro.

      [WARNING]
      .Careful
      ====
      Back up first.

      * one
      * two
      ====

      ****
      Side note.
      ****

      NOTE: Short note.
      """
    And the writer has opened "index.adoc"

  @REQ-090 @C-11
  Scenario: Boxes show their kind, title and content
    Then the editor shows a "Warning" box titled "Careful" with the paragraph "Back up first." and a list
    And the editor shows a sidebar box with the paragraph "Side note."
    And the editor shows a "Note" box with the paragraph "Short note."
    And no box is marked "not editable yet"

  @REQ-091 @BR-33
  Scenario: Editing a paragraph in a box changes only its line
    When the writer places the cursor at the end of "Back up first"
    And the writer types " today"
    And the writer saves
    Then the saved document differs from the loaded one only in the line "Back up first today."

  @REQ-091 @REQ-064
  Scenario: Lists inside a box behave as outside
    When the writer places the cursor at the end of "two"
    And the writer presses Enter
    And the writer types "three"
    And the writer saves
    Then the document contains:
      """
      * one
      * two
      * three
      ====
      """

  @REQ-092 @BR-32
  Scenario: Backspace at the start of a box does not remove its border
    When the writer places the cursor at the start of "Back up first."
    And the writer presses Backspace
    Then the document is unchanged

  @REQ-092 @BR-32
  Scenario: An edit across a box's border is refused
    When the writer selects from "Intro" to "Back up"
    And the writer types "x"
    Then the editor shows M-05
    And the document is unchanged

  @REQ-093
  Scenario: Enter in an empty last paragraph leaves the box
    When the writer places the cursor at the end of "Side note."
    And the writer presses Enter
    And the writer presses Enter
    And the writer types "After the box."
    And the writer saves
    Then the document contains:
      """
      ****
      Side note.
      ****

      After the box.
      """

  @REQ-094 @BR-33
  Scenario: Insert a note around a paragraph
    When the writer places the cursor in "Intro."
    And the writer chooses "Insert" > "Tip"
    And the writer saves
    Then the document starts with:
      """
      [TIP]
      ====
      Intro.
      ====
      """

  @REQ-094 @BR-32
  Scenario: The insert menu offers no box for a selection that reaches into a box
    When the writer selects from "Intro" to "Back up first"
    Then the "Insert" menu offers no box kinds

  @REQ-094 @BR-32
  Scenario: The insert menu offers no third box level
    Given the document "deep.adoc" contains:
      """
      ====
      ****
      Deep.
      ****
      ====
      """
    When the writer opens "deep.adoc"
    And the writer places the cursor in "Deep."
    Then the "Insert" menu offers no box kinds

  @REQ-095 @BR-34
  Scenario: Changing a box's kind rewrites only its style line
    When the writer places the cursor in "Back up first."
    And the writer chooses "Caution" in the box menu
    And the writer saves
    Then the saved document differs from the loaded one only in the line "[CAUTION]"

  @REQ-095 @BR-34
  Scenario: An admonition paragraph changes its label
    When the writer places the cursor in "Short note."
    And the writer chooses "Important" in the style menu
    And the writer saves
    Then the document ends with "IMPORTANT: Short note."

  @REQ-095 @BR-34
  Scenario: A paragraph becomes a note and back
    When the writer places the cursor in "Intro."
    And the writer chooses "Note" in the style menu
    Then the editor shows a "Note" box with the paragraph "Intro."
    When the writer chooses "Normal text" in the style menu
    And the writer saves
    Then the document is unchanged

  @REQ-095 @BR-34
  Scenario: Enter after an admonition paragraph starts a normal paragraph
    When the writer places the cursor at the end of "Short note."
    And the writer presses Enter
    And the writer types "Next."
    And the writer saves
    Then the document ends with:
      """
      NOTE: Short note.

      Next.
      """

  @REQ-095 @BR-34
  Scenario: Enter inside an admonition paragraph keeps the first part a note
    When the writer places the cursor after "Short"
    And the writer presses Enter
    And the writer saves
    Then the document ends with:
      """
      NOTE: Short

      note.
      """

  @REQ-096 @BR-33
  Scenario: Removing a box keeps its content
    When the writer places the cursor in "Side note."
    And the writer chooses "Remove box" in the box menu
    And the writer saves
    Then the document contains "Side note." as a paragraph
    And the document contains no line "****"

  @REQ-096
  Scenario: Removing a box with a title asks first
    When the writer places the cursor in "Back up first."
    And the writer chooses "Remove box" in the box menu
    Then the editor asks whether the title "Careful" may be lost

  @BR-33 @BR-18
  Scenario: An emptied box is not saved
    When the writer deletes all text in the sidebar
    Then the sidebar shows the placeholder "Empty boxes are not saved."
    When the writer saves
    Then the document contains no line "****"

  @BR-32 @C-11
  Scenario: A section title inside a box stays read-only
    Given the document "box.adoc" contains:
      """
      ====
      [discrete]
      == Inside

      Text.
      ====
      """
    When the writer opens "box.adoc"
    Then the heading "Inside" is read-only
    And the paragraph "Text." is editable

  @BR-33 @REQ-094
  Scenario: A box inserted around a box gets its own delimiter length
    Given the document "nest.adoc" contains:
      """
      Intro.

      ====
      Inner.
      ====
      """
    When the writer opens "nest.adoc"
    And the writer selects from "Intro" to "Inner"
    And the writer chooses "Insert" > "Example"
    And the writer saves
    Then the document is:
      """
      =====
      Intro.

      ====
      Inner.
      ====
      =====
      """
    And Asciidoctor reads an example inside an example

  @BR-33
  Scenario: An emptied box with a title keeps title and fences
    When the writer deletes all text in the "Warning" box
    Then the box shows the placeholder "Empty box"
    When the writer saves
    Then the document contains:
      """
      [WARNING]
      .Careful
      ====
      ====
      """

  @REQ-135 @BR-31
  Scenario: Undo of an inserted box is one step
    When the writer places the cursor in "Intro."
    And the writer chooses "Insert" > "Tip"
    And the writer presses Ctrl+Z
    Then the document is unchanged

  @REQ-090 @C-15
  Scenario: An admonition paragraph shows as a box and its text is editable
    When the writer places the cursor at the end of "Short note"
    And the writer types " here"
    And the writer saves
    Then the document ends with "NOTE: Short note here."
