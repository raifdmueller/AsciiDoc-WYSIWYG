@UC-12
Feature: Choose the editing mode for a project
  As an integrator
  I want to start the editor in Wiki mode or Git mode
  So that each team gets the workflow it agreed on

  @BR-43 @BR-56 @SUC-02-R3
  Scenario: Git mode shows Save and Publish
    Given the backend runs in Git mode on branch "main" with upstream "origin/main"
    When the writer opens the editor link
    Then the status reports mode "git" and publish "possible"
    And the editor shows "Save" and "Publish"

  @BR-43 @BR-92
  Scenario: Wiki mode stays as it was
    Given the backend runs without a mode option
    When the writer opens the editor link
    Then the status reports mode "wiki"
    And the editor shows "Save" and no "Publish"

  @BR-57 @UC-12-1a
  Scenario: An unknown mode stops the backend
    When the integrator starts the backend with "--mode review"
    Then the backend exits with code 2
    And the message names "wiki" and "git"

  @BR-74 @BR-93 @UC-12-2a @SUC-01-R3 @SUC-02-R3
  Scenario Outline: Without a branch to publish to, drafts save but Publish explains why
    Given the backend runs in Git mode on <checkout>
    When the writer opens the editor link
    Then the status reports publish "<publish>"
    And "Publish" is disabled with M-44
    And "Save" is enabled

    Examples:
      | checkout                    | publish     |
      | a branch without upstream   | no-upstream |
      | a detached HEAD             | no-branch   |

  @BR-80 @UC-12-2b @SUC-01-R3 @SM-05
  Scenario: Local commits do not stop Git mode
    Given the clone's branch has a commit that is not on "origin/main"
    When the backend starts in Git mode
    Then the status reports workingCopy "diverged"
    And the editor shows the banner M-43

  @BR-84 @UC-12-2c
  Scenario: A second backend on the same clone refuses to start
    Given a backend serves the clone
    When the integrator starts a second backend on the same clone
    Then the second backend exits with code 2
    And the message names the process of the first backend

  @BR-43 @BR-11
  Scenario: Drafts of a Git-mode run are uncommitted changes in Wiki mode
    Given the writer saved a draft of "guide.adoc" in Git mode
    When the backend restarts in Wiki mode
    Then the backend logs that it found 1 draft entry
    And the writer can open "guide.adoc" and sees the draft's text
    And saving "guide.adoc" shows M-10

  @BR-44 @BR-62 @BR-06
  Scenario: Wiki-mode texts contain no Git words
    Given the backend runs in Wiki mode
    And the Wiki catalogue holds at least as many texts as the R2 catalogue
    Then every text on the rendered Wiki-mode pages comes from the Wiki catalogue
    And no text of the Wiki catalogue contains a word of BR-06 outside the note for a developer
    And no rendered Wiki-mode page contains a word of BR-06 outside the note for a developer

  @BR-94 @SUC-01-R3
  Scenario: A lock left by a stopped backend is taken over
    Given the lock of the clone names a process that no longer runs
    When the integrator starts the backend
    Then the backend starts and holds the lock
