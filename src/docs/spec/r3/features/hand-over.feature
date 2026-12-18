@UC-15 @SUC-17
Feature: Hand a version over to a developer
  As a writer who cannot decide a conflict
  I want my version kept safely for a developer
  So that neither my work nor theirs is lost and someone qualified decides

  Background:
    Given the document "index.adoc" contains "Alpha."
    And the writer has opened "index.adoc"
    And a developer changed "Alpha." to "Alpha dev." and pushed it
    And the writer changed "Alpha." to "Alpha mine."

  @BR-51 @BR-76 @BR-77 @BR-44
  Scenario: In Wiki mode the writer hands the version over
    Given the backend runs in Wiki mode
    When the writer saves and chooses "Hand over to a developer" in M-24
    Then the remote has a new branch "asciidoc-editor/handover/<today>-index" whose commit changes "Alpha." to "Alpha mine."
    And the commit's parent is the commit the writer started from
    And the editor shows M-45 and the note for a developer in its variant for a hand-over, in a read-only box with "Copy"
    And no text outside the note contains a word of BR-06

  @BR-78 @BR-125
  Scenario: After the hand-over the editor shows the latest version
    Given the backend runs in Wiki mode
    And the writer handed the version over
    When the writer closes the note
    Then the editor shows "Alpha dev."
    And there are no unsaved changes

  @BR-122
  Scenario: The current branch and the working copy stay unchanged
    Given the backend runs in Wiki mode
    When the writer hands the version over
    Then the remote branch "main" is unchanged
    And the working tree and the index are unchanged

  @BR-51 @BR-78 @BR-123
  Scenario: In Git mode the hand-over starts from the draft's base and discards the draft
    Given the backend runs in Git mode
    And the writer saved a draft of "index.adoc" with "Alpha mine."
    When the writer publishes and chooses "Hand over to a developer" in M-24
    Then the remote has a new branch whose commit has the draft's base commit as parent
    And "index.adoc" has the bytes of the branch again

  @BR-52 @T-029
  Scenario: The note names everything a developer needs and no credentials
    Given the remote's address contains a user name and a password
    And a global "insteadOf" rule adds a token to the remote's address
    When the writer hands the version over
    Then the note names the remote's host and path, the branch, "index.adoc" and the short commit ID
    And the note contains neither the password nor the token

  @BR-52 @UC-15-2b
  Scenario: Without the starting version the note says the whole document shows as changed
    Given the commit the writer started from is older than 200 commits of "index.adoc"
    When the writer hands the version over
    Then the note contains M-46

  @BR-91 @BR-126 @UC-15-2a
  Scenario: A failed hand-over keeps the text
    Given the remote cannot be reached
    When the writer chooses "Hand over to a developer" in M-24
    Then the editor shows M-08 and "Keep a copy of my text"
    And the writer's text is still in the editor

  @BR-124
  Scenario: Without a clipboard, Copy selects the note
    Given the browser offers no clipboard to the page
    And the writer handed the version over
    When the writer chooses "Copy"
    Then the note's text is selected
