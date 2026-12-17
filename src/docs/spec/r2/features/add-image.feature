@UC-09 @SUC-10 @SUC-11
Feature: Add and describe images
  As a writer
  I want to see pictures and add new ones as in Word
  So that I can illustrate the documentation without touching files or Git

  # "The writer uploads <file>" means: Insert > Picture > Upload from this computer, then pick <file>.

  Background:
    Given the backend runs in Wiki mode for a project
    And the project contains the image "docs/images/logo.png"
    And the document "docs/index.adoc" contains:
      """
      = Guide
      :imagesdir: images

      Intro.

      .Our logo
      image::logo.png[Logo,200]

      Text with image:logo.png[small logo] inside.
      """
    And the writer has opened "docs/index.adoc"

  @REQ-103 @C-13
  Scenario: Images show as pictures
    Then the editor shows the picture "logo.png" with the caption "Our logo" and the description "Logo"
    And the editor shows the picture "logo.png" inside the paragraph with the description "small logo"
    And every picture is loaded from the backend's image request

  @REQ-104 @BR-39
  Scenario: Changing the description keeps the other attributes
    When the writer double-clicks the picture with the caption "Our logo"
    And the writer sets "Description" to "Company logo, blue"
    And the writer confirms the dialog
    And the writer saves
    Then the saved document differs from the loaded one only in the line 'image::logo.png["Company logo, blue",200]'

  @REQ-104 @BR-39
  Scenario: Changing the title rewrites only the title line
    When the writer double-clicks the picture with the caption "Our logo"
    And the writer sets "Title" to "The logo"
    And the writer confirms the dialog
    And the writer saves
    Then the saved document differs from the loaded one only in the line ".The logo"

  @REQ-104
  Scenario: An empty description gives a hint but is accepted
    When the writer double-clicks the picture with the caption "Our logo"
    And the writer sets "Description" to ""
    And the writer confirms the dialog
    Then the editor shows M-26
    And the document has unsaved changes

  @REQ-105
  Scenario: Insert an image of the project
    When the writer places the cursor in "Intro."
    And the writer chooses "Insert" > "Picture"
    And the writer picks "docs/images/logo.png" from the list
    And the writer sets "Description" to "Logo again"
    And the writer confirms the dialog
    And the writer saves
    Then the document contains:
      """
      Intro.

      image::logo.png[Logo again]

      .Our logo
      """

  @REQ-106 @REQ-113 @BR-38 @BR-42
  Scenario: Upload a new image and save it with the document in one commit
    When the writer places the cursor in "Intro."
    And the writer chooses "Insert" > "Picture"
    And the writer uploads the PNG file "Screen Shot 1.png"
    And the writer sets "Description" to "Settings page"
    And the writer confirms the dialog
    And the writer saves
    Then the remote branch has one new commit
    And that commit adds "docs/images/screen-shot-1.png" and changes "docs/index.adoc"
    And the document contains "image::screen-shot-1.png[Settings page]"

  @REQ-110 @BR-38
  Scenario: An existing name gets a number, nothing is overwritten
    When the writer uploads the PNG file "Logo.PNG"
    And the writer saves
    Then the commit adds "docs/images/logo-2.png"
    And "docs/images/logo.png" is unchanged

  @REQ-110 @VR-23
  Scenario: A new picture goes where the document's pictures are
    When the writer uploads the PNG file "new.png"
    Then the picture dialog names the folder "docs/images"

  @SUC-11 @BR-38
  Scenario: A name taken meanwhile is renamed by the editor, not the backend
    Given the writer uploaded the PNG file "new.png"
    And a developer pushed "docs/images/new.png" meanwhile
    When the writer saves
    Then the editor shows M-27 naming "new-2.png"
    And the document refers to "new-2.png"
    And the remote has no commit of the writer
    When the writer saves
    Then the commit adds "docs/images/new-2.png"

  @REQ-129 @T-023
  Scenario: A photo with a location gives a hint
    When the writer uploads a JPEG file with a GPS location
    Then the editor shows M-30
    And the picture is added

  @REQ-109 @BR-38
  Scenario Outline: Files that are not pictures are refused
    When the writer uploads <file>
    Then the editor shows M-25
    And the document is unchanged

    Examples:
      | file                                       |
      | the PDF file "manual.pdf"                  |
      | an HTML file named "trick.png"             |
      | a PNG file named "photo.jpg"               |

  @REQ-111
  Scenario: Files over the limit are refused
    When the writer uploads a PNG file of 11 MiB
    Then the editor shows M-25 naming the limit of 10 MiB

  @REQ-109 @REQ-127 @T-020
  Scenario: Scripts in an SVG file never run
    Given the project contains the image "docs/images/evil.svg" with a script that changes the page title
    And the document contains "image::evil.svg[x]"
    When the writer opens the document
    Then the editor shows the picture "evil.svg"
    And the page title is unchanged
    And the image request answers with a content security policy that forbids scripts

  @REQ-108
  Scenario Outline: Images that cannot be shown get a placeholder
    Given the document contains "<macro>"
    When the writer opens the document
    Then the editor shows a placeholder with "<text>"
    And the editor sends no request for the picture to any other address

    Examples:
      | macro                                   | text                 |
      | image::missing.png[x]                   | Picture not found    |
      | image::https://example.com/a.png[x]     | Picture from the web |
      | image::{diagrams}/a.png[x]              | Picture not found    |

  @REQ-110
  Scenario: Projects with Git LFS refuse uploads
    Given the project's ".gitattributes" contains "*.png filter=lfs diff=lfs merge=lfs -text"
    When the writer uploads the PNG file "new.png"
    Then the editor shows M-28

  @REQ-112 @BR-30
  Scenario: An uploaded image survives a closed tab
    When the writer uploads the PNG file "new.png"
    And the writer closes the tab without saving
    And the writer opens "docs/index.adoc" again and restores the draft
    Then the editor shows the picture "new.png"
    When the writer saves
    Then the commit adds "docs/images/new.png"

  @REQ-113 @BR-42
  Scenario: An image added and removed again is not saved
    When the writer uploads the PNG file "new.png"
    And the writer deletes the picture "new.png"
    And the writer types "x" in "Intro."
    And the writer saves
    Then the commit adds no file

  @BR-42 @SUC-11
  Scenario: A failed save leaves no image behind
    Given the remote refuses pushes
    When the writer uploads the PNG file "new.png"
    And the writer saves
    Then the editor shows M-09
    And the working copy contains no file "docs/images/new.png"
    And the working copy, its index and its branch are as before the save

  @SUC-11 @BR-42
  Scenario: A save whose working copy cannot take it over still counts as saved
    Given the writer uploaded the PNG file "new.png"
    And a local process creates an untracked file "docs/images/new.png" after the checks of the save
    When the writer saves
    Then the editor shows "Saved"
    And the remote branch has the writer's commit with "docs/images/new.png"
    And the untracked file "docs/images/new.png" is unchanged

  @SUC-11 @BR-38 @T-024
  Scenario: Git attributes that would change a picture refuse the upload
    Given the project's ".gitattributes" contains "*.gif text eol=crlf"
    When the writer uploads the GIF file "anim.gif"
    Then the editor shows M-31

  @VR-18 @VR-24
  Scenario Outline: New file names are made safe
    When the writer uploads the PNG file "<picked>"
    Then the picture dialog names the file "<stored>"

    Examples:
      | picked             | stored              |
      | Screen Shot 1.PNG  | screen-shot-1.png   |
      | Übersicht.png      | ubersicht.png       |
      | Straße.png         | strasse.png         |
      | .hidden.png        | hidden.png          |
      | con.png            | image-con.png       |
      | 日本.png           | image.png           |

  @VR-24 @T-025
  Scenario Outline: The backend refuses unsafe new paths
    When a client saves with a new file at "<path>"
    Then the backend answers <status>

    Examples:
      | path                    | status |
      | docs./a.png             | 422    |
      | docs/con/a.png          | 422    |
      | docs/IMAGES~1/a.png     | 422    |
      | docs/images/a.png:x     | 400    |
      | Docs/images/logo.png    | 409    |

  @REQ-128 @T-026
  Scenario: Saves without a declared length are refused
    When a client sends a save with files without Content-Length
    Then the backend answers 411

  @REQ-103 @REQ-127 @T-020
  Scenario: No request carries the token in its address
    When the writer opens "docs/index.adoc"
    Then no request of the editor has "token" in its address
    And every picture's blob: address is revoked after the picture is shown

  @REQ-109
  Scenario: A picture with too many pixels is refused
    When the writer uploads a PNG file that declares 10,000 by 5,000 pixels
    Then the editor shows M-25

  @SUC-12
  Scenario: The upload asks the backend whether the name is free
    Given an untracked file "docs/images/new.png" exists
    When the writer uploads the PNG file "new.png"
    Then the picture dialog names the file "new-2.png"
