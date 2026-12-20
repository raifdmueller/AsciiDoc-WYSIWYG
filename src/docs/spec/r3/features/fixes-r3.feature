@R3
Feature: Unsaved changes of an older version and a clone behind the remote
  As a writer
  I want unsaved changes from an earlier visit to be merged, not refused
  So that a change of others meanwhile does not cost me my work

  @BR-53 @BR-79 @UC-01-R3-1b
  Scenario: Unsaved changes of an older version are merged
    Given the writer changed "Beta." to "Beta mine." in "index.adoc" and closed the browser without saving
    And a developer changed "Alpha." to "Alpha dev." and pushed it
    When the writer opens "index.adoc" and restores the unsaved changes
    Then the editor shows "Alpha dev." and "Beta mine." and M-14

  @BR-79 @UC-13-6b
  Scenario: Unsaved changes keep their new pictures
    Given the writer inserted a new picture into "index.adoc" and closed the browser without saving
    When the writer opens "index.adoc" and restores the unsaved changes
    Then the editor shows the new picture

  @BR-127
  Scenario: Unsaved changes kept before R3 are refused as before
    Given the browser keeps unsaved changes of another version without a base text
    When the writer opens the document and restores them
    Then the editor shows M-07

  @BR-80 @SM-05
  Scenario: Git mode shows when the clone is behind
    Given the backend runs in Git mode
    And the clone's branch is behind its upstream after a refused adoption
    When the writer opens the editor link
    Then the editor shows the banner M-43

  @BR-128 @UC-13-6b
  Scenario: A browser that refuses to store unsaved changes says so
    Given the browser refuses to store more data for the editor
    When the writer changes a paragraph
    Then the editor shows M-20

  @BR-132 @T-013 @T-033
  Scenario: A Git setting the editor does not know stops the start
    Given the working copy's own configuration sets "core.editor" to "vi"
    When the integrator starts the backend
    Then the backend exits with code 2 and names "core.editor"

  @BR-135 @T-033
  Scenario: A remote inside the clone stops the start
    Given the working copy's remote "origin" has the URL "."
    When the integrator starts the backend
    Then the backend exits with code 2 and names "remote.origin.url"

  @BR-132 @T-013
  Scenario: The settings of ordinary clones on Windows, macOS and Linux are allowed
    Given the working copy's own configuration holds the settings that "git clone" writes on Windows, macOS and Linux, a local "core.hooksPath" and "branch.main.vscode-merge-base"
    When the integrator starts the backend
    Then the backend starts
