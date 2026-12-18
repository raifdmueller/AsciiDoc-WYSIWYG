@UC-12 @BR-43 @BR-44
Feature: Choose the editing mode for a project
  As an integrator
  I want to start the editor in Wiki mode or Git mode
  So that each team gets the workflow it agreed on

  @REQ-140 @SUC-02
  Scenario: Git mode shows Save and Publish
    Given the backend runs in Git mode on branch "main" with upstream "origin/main"
    When the writer opens the editor link
    Then the status reports mode "git" and publish "possible"
    And the editor shows "Save" and "Publish"

  @REQ-140
  Scenario: Wiki mode stays as it was
    Given the backend runs without a mode option
    When the writer opens the editor link
    Then the status reports mode "wiki"
    And the editor shows "Save" and no "Publish"

  @REQ-141
  Scenario: An unknown mode stops the backend
    When the integrator starts the backend with "--mode review"
    Then the backend exits with code 2
    And the message names "wiki" and "git"

  @REQ-158 @SUC-02
  Scenario: Without an upstream, drafts save but Publish explains why
    Given the backend runs in Git mode on a branch without upstream
    When the writer opens the editor link
    Then "Publish" is disabled with M-44
    And "Save" is enabled

  @REQ-146 @BR-06
  Scenario: Wiki-mode texts contain no Git words
    Given the backend runs in Wiki mode
    Then no text of the Wiki catalogue contains a word of BR-06 outside the note for a developer
