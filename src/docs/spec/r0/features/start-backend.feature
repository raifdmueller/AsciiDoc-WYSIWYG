@UC-02 @SUC-01
Feature: Start the editor for a project
  As an integrator
  I want to start the editor with one command
  So that a writer can edit the project's documents

  Scenario: Start with a document
    Given a Git working copy whose branch tracks a remote branch
    When the integrator runs "asciidoc-wysiwyg serve --project . --doc src/docs/index.adoc"
    Then the backend listens on 127.0.0.1
    And the console shows an editor URL with a token and "doc=src/docs/index.adoc"

  Scenario: A new token for every run
    When the integrator starts the backend twice
    Then the two editor URLs contain different tokens

  Scenario Outline: The project is not ready
    Given <situation>
    When the integrator runs "asciidoc-wysiwyg serve --project ."
    Then the command exits with code 2
    And standard error explains the reason

    Examples:
      | situation                                         |
      | a directory that is not a Git working copy        |
      | a working copy whose branch tracks no remote      |
      | a working copy with commits missing on the remote |
      | a working copy whose own configuration runs programs |

  @BR-15
  Scenario: The document path is not allowed
    When the integrator runs "asciidoc-wysiwyg serve --doc ../secret.adoc"
    Then the command exits with code 1

  Scenario: Invalid arguments
    When the integrator runs "asciidoc-wysiwyg serve --port abc"
    Then the command exits with code 1
    And standard error shows usage help

  Scenario: The port is taken
    Given port 8080 is in use
    When the integrator runs "asciidoc-wysiwyg serve --port 8080"
    Then the command exits with code 3

  @REQ-042
  Scenario: The same project gets the same port
    When the integrator starts the backend for the same project twice without "--port"
    Then both editor URLs use the same port between 49152 and 65535

  @REQ-042
  Scenario: The stable port is taken
    Given the project's stable port is in use
    When the integrator runs "asciidoc-wysiwyg serve --project ."
    Then the backend listens on another free port
    And the console says that unsaved drafts of earlier sessions are not available

  @REQ-038
  Scenario: Stopping waits for a running save
    Given a save is running
    When the integrator presses Ctrl+C
    Then the save completes
    And the command exits with code 0
