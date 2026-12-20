@UC-14 @SUC-16
Feature: Publish drafts
  As a writer in Git mode
  I want to publish my drafts with a message
  So that they reach the team's branch as one reviewed change

  Background:
    Given the backend runs in Git mode on branch "main" with upstream "origin/main"
    And the writer saved drafts of "guide.adoc" and "intro.adoc"

  @BR-66 @BR-67 @BR-110 @BR-111
  Scenario: The publish dialog lists the target, the drafts and a prefilled message
    When the writer chooses "Publish"
    Then the dialog names the branch "main"
    And the dialog lists "guide.adoc" and "intro.adoc", both chosen
    And the message is "Update 2 documents"

  @BR-47 @BR-81 @BR-117 @BR-119
  Scenario: The chosen drafts become one commit on the branch
    Given the developer has staged a change to "notes.txt"
    When the writer publishes "guide.adoc" only, with the message "Explain the setup"
    Then "origin/main" has one new commit with the message "Explain the setup"
    And the commit changes "guide.adoc" only
    And "notes.txt" is still staged
    And the draft list names "intro.adoc" only
    And the clone's branch points at the new commit
    And the editor shows M-40

  @BR-47 @BR-66
  Scenario: A publish brings along the pictures the chosen documents refer to
    Given the writer saved "guide.adoc" with a new picture "images/a.png"
    And the writer saved "intro.adoc" with a new picture "images/b.png"
    When the writer chooses "Publish" and leaves "intro.adoc" out
    Then the dialog shows "images/a.png" under "guide.adoc"
    When the writer publishes
    Then the commit adds "images/a.png" and not "images/b.png"
    And "images/b.png" stays a picture entry of the draft "intro.adoc"

  @BR-67 @UC-14-2a @VR-25
  Scenario: An empty message keeps Publish disabled
    When the writer chooses "Publish" and clears the message
    Then "Publish" in the dialog is disabled and says why

  @BR-89 @UC-14-2b
  Scenario: Drafts saved on another branch are not published there
    Given the developer switched the clone to branch "release"
    When the writer chooses "Publish"
    Then the dialog shows M-48 naming "main" and "release"
    And the dialog offers no "Publish"

  @BR-49 @BR-70 @BR-113 @BR-114 @UC-14-3b
  Scenario: A document changed on the remote is merged before publishing
    Given a developer changed another paragraph of "guide.adoc" and pushed it
    When the writer publishes both drafts
    Then nothing is committed
    And the editor merges "guide.adoc" with the latest version and shows M-14
    And the editor saves the merged draft and opens the publish dialog again with the same message
    And after the writer publishes again, "origin/main" holds both changes

  @BR-70 @UC-11
  Scenario: Overlapping changes at publish lead to the choice per conflict
    Given a developer changed the same paragraph of "guide.adoc" and pushed it
    When the writer publishes both drafts
    Then the editor shows M-24 for "guide.adoc"
    When the writer keeps their version
    Then the editor saves the draft and opens the publish dialog again

  @BR-69 @UC-14-4a
  Scenario: A branch that moved for another file between fetch and push is no conflict
    Given a developer pushes a change to "other.adoc" after the backend fetched and before it pushes
    When the writer publishes both drafts
    Then "origin/main" has the developer's commit and then the writer's commit
    And the editor shows M-40

  @BR-69 @BR-48
  Scenario: A branch that keeps moving answers busy
    Given a developer pushes a change to "other.adoc" before each of the backend's two pushes
    When the writer publishes both drafts
    Then the editor shows M-09
    And the branch, the index, the working tree and the draft list are unchanged

  @BR-48 @UC-14-3c
  Scenario: An unreachable remote changes nothing
    Given the remote cannot be reached
    When the writer publishes both drafts
    Then the editor shows M-08
    And the branch, the index, the working tree and the draft list are unchanged

  @BR-68 @BR-48 @BR-112
  Scenario: A failing signature changes nothing
    Given the clone is set to sign commits with a key that cannot be used
    When the writer publishes both drafts
    Then the editor shows M-10
    And the remote, the branch, the index, the working tree and the draft list are unchanged

  @BR-55 @BR-81 @BR-97 @UC-14-5c
  Scenario: A push whose answer is lost counts as done if the remote has the commit
    Given the remote accepts the push but the answer does not arrive in time
    When the writer publishes both drafts
    Then the backend fetches once more and finds the commit
    And the editor shows M-40
    And the draft list is empty

  @BR-50 @BR-71 @BR-72 @BR-85 @BR-108 @UC-14-5a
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

  @BR-50 @BR-116 @VR-26
  Scenario: A new branch never replaces an existing one
    Given the remote refuses pushes to "main"
    And the remote has a branch "asciidoc-editor/<today>-guide"
    When the writer publishes to a new branch
    Then the editor proposes "asciidoc-editor/<today>-guide-2"
    And "asciidoc-editor/<today>-guide" on the remote is unchanged

  @BR-85 @BR-121 @BR-130
  Scenario: Control and format characters in the remote's reason are removed
    Given the remote refuses pushes to "main" with a reason that contains a right-to-left override and an escape sequence
    When the writer publishes both drafts
    Then M-41 shows the reason without these characters
    And the log shows the reason with its control characters escaped

  @BR-83 @BR-131 @T-033
  Scenario: Settings of the clone do not widen the push
    Given the clone sets "push.followTags", "push.recurseSubmodules" and "push.pushOption"
    And the clone has an annotated tag that is not on the remote
    And the clone has a pre-push hook that writes a file
    When the writer publishes both drafts
    Then the remote received the writer's commit and no tag
    And the hook's file does not exist

  @BR-73 @BR-81 @BR-120 @UC-14-5b @SM-05
  Scenario: A clone that cannot take the commit over is behind
    Given a developer changed "other.adoc" and pushed it
    And the developer has an uncommitted change to "other.adoc" in the project folder
    When the writer publishes "guide.adoc"
    Then "origin/main" has the writer's commit
    And the editor shows M-42 and the banner M-43
    And "other.adoc" keeps the developer's bytes
    And "guide.adoc" has the bytes of "HEAD" in the project folder
    And after "git pull" "guide.adoc" has the writer's bytes

  @BR-134 @BR-118 @UC-14-5b
  Scenario: Typing during a publish the clone cannot take over keeps the published change
    Given a developer changed "other.adoc" and pushed it
    And the developer has an uncommitted change to "other.adoc" in the project folder
    And the remote takes a while to answer
    When the writer publishes "guide.adoc" and types in it while the publish runs
    And the editor shows M-42
    And the writer saves
    Then the draft of "guide.adoc" holds the published text and the typing
    And the next publish sends only the typing

  @BR-139 @UC-14-3d
  Scenario: Unpushed local commits on a drafted document stop the publish
    Given a developer committed a change to "guide.adoc" and did not push it
    And the writer saved a draft of "guide.adoc" on top of it
    When the writer publishes "guide.adoc"
    Then the editor shows M-50 naming "guide.adoc"
    And nothing is pushed and the draft stays

  @BR-49 @SM-05
  Scenario: A local commit on another file needs no merge
    Given a developer committed a change to "intro.adoc" and did not push it
    And the writer saved a draft of "guide.adoc"
    When the writer publishes "guide.adoc"
    Then the remote holds the writer's "guide.adoc" and the old "intro.adoc"

  @BR-47 @SM-05
  Scenario: Local commits of the developer never go out with a publish
    Given the clone's branch has a commit that is not on "origin/main"
    When the writer publishes "guide.adoc"
    Then the writer's commit has the old tip of "origin/main" as parent
    And the status reports workingCopy "diverged"

  @BR-46 @UC-14-3a
  Scenario: A draft changed outside the editor is not published
    Given the developer changed "guide.adoc" in the project folder
    When the writer publishes "guide.adoc"
    Then nothing is committed
    And the editor shows M-37 for "guide.adoc"

  @BR-48
  Scenario: A path without a draft is refused
    When the editor asks to publish "notes.txt"
    Then the backend answers "422 NOT_A_DRAFT"
    And nothing is committed
    And the editor shows M-09 and reloads the draft list

  @BR-75 @BR-118
  Scenario: Save, Publish and Discard wait while a publish runs
    Given the remote answers the push only after 5 seconds
    When the writer publishes both drafts
    Then "Save", "Publish" and "Discard" are disabled and the editor shows "Publishing…"
    And the writer can still type in the open document

  @BR-88
  Scenario: One publish takes at most 100 drafts
    Given the writer saved drafts of 101 documents
    When the writer chooses "Publish"
    Then the first 100 drafts by path are chosen
    And the dialog says that one publish takes at most 100

  @BR-82 @BR-129 @T-029
  Scenario: A publish is logged without message, content or credentials
    Given the remote's address contains a user name and a password
    When the writer publishes "guide.adoc" with the message "Secret plan"
    Then the log names "guide.adoc", "main", the commit ID and the outcome
    And the log contains neither "Secret plan", the document's text nor the password

  @BR-109
  Scenario: Unsaved changes are saved as a draft before the dialog opens
    Given the writer changed "guide.adoc" without saving
    When the writer chooses "Publish" and confirms M-38
    Then the draft of "guide.adoc" has the changed text
    And the publish dialog opens

  @BR-115 @SUC-16
  Scenario: More than 10 changed documents are merged in rounds
    Given the writer saved drafts of 12 documents
    And a developer changed all 12 documents and pushed them
    When the writer publishes all drafts
    Then the editor merges 10 documents and the writer publishes again
    And then merges the remaining 2 documents
    And after the last publish "origin/main" holds the writer's 12 changes
