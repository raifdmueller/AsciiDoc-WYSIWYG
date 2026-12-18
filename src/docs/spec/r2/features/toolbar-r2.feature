Feature: A compact toolbar
  As a writer
  I want a toolbar I recognise at a glance
  So that it stays small and familiar from Word or Confluence

  Background:
    Given the backend runs in Wiki mode for a project
    And the writer has opened "index.adoc"

  @REQ-137
  Scenario: Toolbar buttons show icons with names
    Then every toolbar button shows an icon instead of its text
    And every toolbar button has its label as name and a tooltip with its shortcut

  @REQ-138
  Scenario: A narrow window keeps the toolbar in one row
    Given the writer has opened a document in a window 480 pixels wide
    Then the toolbar is one row high
    And the controls that do not fit are in the "More" menu
    And each of them works from there
