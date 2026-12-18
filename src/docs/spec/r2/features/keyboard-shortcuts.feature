@REQ-136
Feature: See all keyboard shortcuts
  As a writer
  I want one overview of the keyboard shortcuts
  So that I find them without hovering over every button

  Background:
    Given the backend runs in Wiki mode for a project
    And the writer has opened "index.adoc"

  Scenario: The shortcut dialog lists every shortcut
    When the writer presses Ctrl+/
    Then a dialog lists every shortcut of the keyboard map, grouped as "Text", "Structure" and "Document"

  Scenario: The shortcut dialog shows Cmd on macOS
    Given the writer works on macOS
    When the writer presses Cmd+/
    Then the dialog shows "Cmd+B" for bold and no "Ctrl"

  Scenario: Escape closes the shortcut dialog and keeps the cursor
    When the writer places the cursor in "Intro."
    And the writer presses Ctrl+/
    And the writer presses Escape
    Then the dialog is closed
    And typed text goes where the cursor was

  Scenario: The shortcut dialog opens while the text is read-only
    Given the text is read-only because of a conflict
    When the writer chooses "Keyboard shortcuts"
    Then the dialog lists the shortcuts
