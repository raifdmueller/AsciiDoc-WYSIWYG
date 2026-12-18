@UC-14 @SUC-16 @BR-47 @BR-48
Feature: Publish drafts
  As a writer in Git mode
  I want to publish my drafts with a message
  So that they reach the team's branch as one reviewed change

  Background:
    Given the backend runs in Git mode on branch "main" with upstream "origin/main"
    And the writer saved drafts of "guide.adoc" and "intro.adoc"

  @REQ-150 @REQ-151
  Scenario: The publish dialog lists the target, the drafts and a prefilled message
    When the writer chooses "Publish"
    Then the dialog names the branch "main"
    And the dialog lists "guide.adoc" and "intro.adoc", both chosen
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

  @BR-47 @REQ-150
  Scenario: A publish brings along the pictures the chosen documents refer to
    Given the writer saved "guide.adoc" with a new picture "images/a.png"
    And the writer saved "intro.adoc" with a new picture "images/b.png"
    When the writer chooses "Publish" and leaves "intro.adoc" out
    Then the dialog shows "images/a.png" under "guide.adoc"
    When the writer publishes
    Then the commit adds "images/a.png" and not "images/b.png"
    And "images/b.png" stays a picture entry of the draft "intro.adoc"

  @REQ-151 @VR-25
  Scenario: An empty message keeps Publish disabled
    When the writer chooses "Publish" and clears the message
    Then "Publish" in the dialog is disabled and says why

  @REQ-150 @SUC-16
  Scenario: Drafts saved on another branch are not published there
    Given the developer switched the clone to branch "release"
    When the writer chooses "Publish"
    Then the dialog shows M-48 naming "main" and "release"
    And the dialog offers no "Publish"

  @BR-49 @REQ-154
  Scenario: A document changed on the remote is merged before publishing
    Given a developer changed another paragraph of "guide.adoc" and pushed it
    When the writer publishes both drafts
    Then nothing is committed
    And the editor merges "guide.adoc" with the latest version and shows M-14
    And after the writer publishes again, "origin/main" holds both changes

  @BR-49 @REQ-154 @UC-11 @REQ-160
  Scenario: Overlapping changes at publish lead to the choice per conflict
    Given a developer changed the same paragraph of "guide.adoc" and pushed it
    When the writer publishes both drafts
    Then the editor shows M-24 for "guide.adoc" with "Hand over to a developer"

  @REQ-153
  Scenario: A branch that moved for another file between fetch and push is no conflict
    Given a developer pushes a change to "other.adoc" after the backend fetched and before it pushes
    When the writer publishes both drafts
    Then "origin/main" has the developer's commit and then the writer's commit
    And the editor shows M-40

  @REQ-153
  Scenario: A branch that keeps moving answers busy
    Given a developer pushes a change to "other.adoc" before each of the backend's two pushes
    When the writer publishes both drafts
    Then the editor shows M-09
    And the branch, the index, the working tree and the draft list are unchanged

  @BR-48
  Scenario: An unreachable remote changes nothing
    Given the remote cannot be reached
    When the writer publishes both drafts
    Then the editor shows M-08
    And the branch, the index, the working tree and the draft list are unchanged

  @BR-48 @REQ-152
  Scenario: A failing signature changes nothing
    Given the clone is set to sign commits with a key that cannot be used
    When the writer publishes both drafts
    Then the editor shows M-10
    And the remote, the branch, the index, the working tree and the draft list are unchanged

  @BR-48 @BR-55
  Scenario: A push whose answer is lost counts as done if the remote has the commit
    Given the remote accepts the push but the answer does not arrive in time
    When the writer publishes both drafts
    Then the backend fetches once more and finds the commit
    And the editor shows M-40
    And the draft list is empty

  @BR-50 @REQ-155 @REQ-156 @REQ-170
  Scenario: A protected branch offers a new branch
    Given the remote refuses pushes to "main" with the reason "protected branch hook declined"
    When the writer publishes both drafts
    Then the backend answers "502 REMOTE_REJECTED"
    And the editor shows M-41 with "protected branch hook declined" as text
    When the writer chooses "Publish to a new branch"
    Then the remote has a new branch "asciidoc-editor/<today>-guide" with one commit
    And "main" on the remote is unchanged
    And the editor shows the note for a developer in its variant for a refused publish
    And "guide.adoc" and "intro.adoc" have the bytes of "main" again

  @BR-50 @VR-26
  Scenario: A new branch never replaces an existing one
    Given the remote refuses pushes to "main"
    And the remote has a branch "asciidoc-editor/<today>-guide"
    When the writer publishes to a new branch
    Then the editor proposes "asciidoc-editor/<today>-guide-2"
    And "asciidoc-editor/<today>-guide" on the remote is unchanged

  @REQ-170 @SUC-16
  Scenario: Control and format characters in the remote's reason are removed
    Given the remote refuses pushes to "main" with a reason that contains a right-to-left override and an escape sequence
    When the writer publishes both drafts
    Then M-41 shows the reason without these characters

  @REQ-168 @T-033
  Scenario: Settings of the clone do not widen the push
    Given the clone sets "push.followTags", "push.recurseSubmodules" and "push.pushOption"
    And the clone has an annotated tag that is not on the remote
    And the clone has a pre-push hook that writes a file
    When the writer publishes both drafts
    Then the remote received the writer's commit and no tag
    And the hook's file does not exist

  @BR-48 @REQ-157 @SM-05
  Scenario: A clone that cannot take the commit over is behind
    Given a developer changed "other.adoc" and pushed it
    And the developer has an uncommitted change to "other.adoc" in the project folder
    When the writer publishes "guide.adoc"
    Then "origin/main" has the writer's commit
    And the editor shows M-42 and the banner M-43
    And "other.adoc" keeps the developer's bytes
    And "guide.adoc" has the bytes of "HEAD" in the project folder
    And after "git pull" "guide.adoc" has the writer's bytes

  @SM-05 @BR-47
  Scenario: Local commits of the developer never go out with a publish
    Given the clone's branch has a commit that is not on "origin/main"
    When the writer publishes "guide.adoc"
    Then the writer's commit has the old tip of "origin/main" as parent
    And the status reports workingCopy "diverged"

  @BR-46
  Scenario: A draft changed outside the editor is not published
    Given the developer changed "guide.adoc" in the project folder
    When the writer publishes "guide.adoc"
    Then nothing is committed
    And the editor shows M-37 for "guide.adoc"

  @SUC-16
  Scenario: A path without a draft is refused
    When the editor asks to publish "notes.txt"
    Then the backend answers "422 NOT_A_DRAFT"
    And the editor shows M-09 and reloads the draft list
