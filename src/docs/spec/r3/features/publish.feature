@UC-14 @SUC-16 @BR-47 @BR-48
Feature: Publish drafts
  As a writer in Git mode
  I want to publish my drafts with a message
  So that they reach the team's branch as one reviewed change

  Background:
    Given the backend runs in Git mode on branch "main" with upstream "origin/main"
    And the writer saved drafts of "guide.adoc" and "intro.adoc"

  @REQ-150 @REQ-151
  Scenario: The publish dialog lists the drafts with a prefilled message
    When the writer chooses "Publish"
    Then the dialog lists "guide.adoc" and "intro.adoc", both chosen
    And the message is "Update 2 documents"

  @BR-47
  Scenario: The chosen drafts become one commit on the branch
    Given the developer has staged a change to "notes.txt"
    When the writer publishes "guide.adoc" only, with the message "Explain the setup"
    Then "origin/main" has one new commit with the message "Explain the setup"
    And the commit changes "guide.adoc" only
    And "notes.txt" is still staged
    And the draft list names "intro.adoc" only
    And the editor shows M-40

  @REQ-151 @VR-25
  Scenario: An empty message keeps Publish disabled
    When the writer chooses "Publish" and clears the message
    Then "Publish" in the dialog is disabled and says why

  @BR-49 @REQ-154
  Scenario: A document changed on the remote is merged before publishing
    Given a developer changed another paragraph of "guide.adoc" and pushed it
    When the writer publishes both drafts
    Then nothing is committed
    And the editor merges "guide.adoc" with the latest version and shows M-14
    And after the writer publishes again, "origin/main" holds both changes

  @BR-49 @REQ-154 @UC-11
  Scenario: Overlapping changes at publish lead to the choice per conflict
    Given a developer changed the same paragraph of "guide.adoc" and pushed it
    When the writer publishes both drafts
    Then the editor shows M-24 for "guide.adoc"

  @REQ-153
  Scenario: A branch that moved for another file is no conflict
    Given a developer changed "other.adoc" and pushed it
    When the writer publishes both drafts
    Then "origin/main" has the developer's commit and then the writer's commit

  @BR-48
  Scenario: An unreachable remote changes nothing
    Given the remote cannot be reached
    When the writer publishes both drafts
    Then the editor shows M-08
    And the branch, the index, the working tree and the draft list are unchanged

  @BR-50 @REQ-155 @REQ-156
  Scenario: A protected branch offers a new branch
    Given the remote refuses pushes to "main" with the reason "protected branch hook declined"
    When the writer publishes both drafts
    Then the editor shows M-41 with "protected branch hook declined"
    When the writer chooses "Publish to a new branch"
    Then the remote has a new branch "docs/<today>-guide" with one commit
    And "main" on the remote is unchanged
    And the editor shows the note for a developer
    And "guide.adoc" and "intro.adoc" have the bytes of "main" again

  @BR-50
  Scenario: A new branch never replaces an existing one
    Given the remote refuses pushes to "main"
    And the remote has a branch "docs/<today>-guide"
    When the writer publishes to a new branch
    Then the editor proposes "docs/<today>-guide-2"

  @BR-48 @REQ-157 @SM-05
  Scenario: A clone that cannot take the commit over is behind
    Given the developer changed "intro.adoc" in the project folder after a remote change to it
    And a developer changed "intro.adoc" and pushed it
    When the writer publishes "guide.adoc"
    Then "origin/main" has the writer's commit
    And the editor shows M-42 and the banner M-43
    And "intro.adoc" keeps the developer's bytes

  @BR-46
  Scenario: A draft changed outside the editor is not published
    Given the developer changed "guide.adoc" in the project folder
    When the writer publishes "guide.adoc"
    Then nothing is committed
    And the editor shows M-37 for "guide.adoc"
