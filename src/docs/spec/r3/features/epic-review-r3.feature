@R3
Feature: Drafts survive a stopped backend, and the clone's own settings stay harmless
  As a writer
  I want a stopped backend, a hidden change or a crafted clone never to cost me a draft or run a program
  So that I can trust Git mode with my work

  @BR-96 @SUC-13
  Scenario: A backend stopped while it saves keeps the earlier draft
    Given "guide.adoc" has a saved draft
    And the backend stops after it recorded the next save and before it wrote the file
    When the backend starts again and the writer opens the draft list
    Then the list shows "guide.adoc" as "Draft saved"

  @BR-120 @BR-97 @UC-14-5c
  Scenario: A publish the clone did not take over before a stop returns the file
    Given the remote accepted the publish of "guide.adoc"
    And the backend stopped before the clone took the publish over
    When the backend starts again and the writer opens the draft list
    Then the list is empty and "guide.adoc" holds the version of "HEAD"

  @BR-54 @UC-13-3b
  Scenario: A change hidden from Git is not a clean file
    Given a developer changed "guide.adoc" and marked it assume-unchanged or skip-worktree
    When the writer saves "guide.adoc" for the first time
    Then the backend answers "DOCUMENT_NOT_CLEAN" and the developer's change stays

  @BR-81
  Scenario: A publish the remote accepted counts when a later step fails
    Given the remote accepted the publish of "guide.adoc"
    And reading another draft fails afterwards
    When the backend answers the publish
    Then the answer is a success and the remote holds the published version

  @BR-138 @SUC-14
  Scenario: A full queue refuses the draft list
    Given eight requests wait behind a running publish
    When the editor asks for the draft list
    Then the backend answers "503 BUSY"

  @BR-135 @T-033
  Scenario: A percent-encoded file URL into the clone stops the start
    Given the working copy's remote "origin" has a "file://" URL into the clone with "%64" for "d"
    When the integrator starts the backend
    Then the backend exits with code 2 and names "remote.origin.url"

  @BR-132 @T-013 @T-033
  Scenario: A setting that runs a hook or reaches a URL stops the start
    Given the working copy's own configuration sets "gc.recentObjectsHook" or "fetch.bundleURI"
    When the integrator starts the backend
    Then the backend exits with code 2 and names the key

  @BR-136 @T-033
  Scenario: A fetch never enters a submodule
    Given a submodule's own configuration names a program as its remote
    And a colleague moved the submodule on the remote
    When the backend fetches
    Then the program does not run

  @BR-137 @T-035
  Scenario: A lock file that is a link stops the start
    Given the lock file of the clone is a symbolic link to a file elsewhere
    When the integrator starts the backend
    Then the backend exits with code 2 and the other file stays unchanged

  @BR-54 @UC-13-3b @T-031
  Scenario: A document that is a link is not a draft
    Given a colleague committed "link.adoc" as a symbolic link to "guide.adoc"
    When the writer saves "link.adoc" for the first time
    Then the backend answers "DOCUMENT_NOT_CLEAN" and "guide.adoc" stays unchanged

  @BR-138 @SUC-16
  Scenario: A full queue refuses a publish before reading it
    Given eight requests wait behind a running publish
    When the editor sends another publish
    Then the backend answers "503 BUSY" without reading the request body
