/**
 * Message catalogue (spec R0 to R2, chapter 7, and the texts R3 shows in Wiki mode). Only these
 * texts reach the writer in Wiki mode (BR-06, BR-44).
 */
export const MESSAGES = {
  "M-01": "The editor cannot reach the document server. Please ask your administrator to start it.",
  "M-02": "This document cannot be found.",
  "M-03": "This link is no longer valid. Please ask your administrator for a new link.",
  "M-04": "This document contains nothing you can edit yet.",
  "M-05": "This part cannot be edited yet.",
  "M-07":
    "Someone else changed this document while you were editing. Your changes are not saved yet.",
  "M-08":
    "Your changes could not be saved because the connection failed. Your text is still here. Please try again.",
  "M-09":
    "Your changes could not be saved. Your text is still here. Please try again later or ask your administrator.",
  "M-10":
    "Your changes cannot be saved right now because of a setup problem. Your text is still here. Please ask your administrator.",
  "M-11": "The editor cannot open this document.",
  "M-12": "Your text is too large to be saved. Please shorten it or keep a copy.",
  "M-13": "You have unsaved changes from an earlier visit.",
  "M-14":
    "Someone else changed other parts of this document meanwhile. Their changes are now included in your text. Please check it and save again.",
  "M-15":
    "Please enter a web address that starts with http:// or https:// and has no spaces or special characters such as * ' { }.",
  "M-16":
    "Link text cannot contain special characters such as * _ [ ] { }. Please use plain words.",
  "M-17": "This project contains no documents you can open.",
  "M-18":
    "Only the first 10,000 documents of this project are listed. To open another one, ask your administrator for its link.",
  "M-19": "This change is not possible here yet. Your text stays as it was.",
  "M-20":
    "Your unsaved changes could not be kept in this browser. Please save them or keep a copy before you open another document.",
  "M-21": "This text is too long to paste at once. Please paste at most 5,000 lines.",
  "M-22":
    "Your text cannot be saved safely. Please keep a copy of your text and report the problem.",
  "M-23": "This line would end the code box. Please change it, for example by adding a space.",
  "M-24":
    "You and someone else changed the same parts of this document. Please choose which version to keep for each part.",
  "M-25":
    "This file cannot be added. Pictures must be PNG, JPEG, GIF, WebP or SVG files of at most 10 MiB, and all new pictures together at most 20 MiB.",
  "M-26":
    "Pictures without a description are read out by their file name. Please describe what the picture shows.",
  "M-27":
    'A picture with the same name was added meanwhile. Your picture now has the name "{name}". Please save again.',
  "M-28":
    "New pictures cannot be added to this project from the editor. Please ask your administrator. You can still use pictures that are already in the project.",
  "M-29":
    "This web address contains a user name or password. Everyone who reads the document can see it.",
  "M-30":
    "This photo contains the place where it was taken. Everyone who can read the documentation can see it. If that is not wanted, please remove the location from the photo and add it again.",
  "M-31":
    "A new picture cannot be stored in this folder of the project. Please ask your administrator. You can still use pictures that are already in the project.",
  "M-32": "You can add at most 20 new pictures before saving. Please save first.",
  "M-33": "A description cannot contain { or } or line breaks. Please use plain words.",
  "M-34": "This table cannot grow any further in the editor. Please ask a developer to split it.",
  "M-35": "This box has a title or a link target that will be lost. Remove the box anyway?",
  // R3 (chapter 6): the hand-over shows these in both modes (BR-44, BR-76, BR-77).
  "M-45": "Your version is stored safely for a developer. Please send them the note below.",
  "hand-over": "Hand over to a developer",
  "developer-note": "Note for a developer",
  "copy": "Copy",
  "close": "Close",
} as const;

export type MessageId = keyof typeof MESSAGES;

/** The text of a message; `{name}` stands for `name` (M-27). */
export function messageText(id: MessageId, name?: string): string {
  const text: string = MESSAGES[id];
  return name === undefined ? text : text.replace("{name}", name);
}

/** C-15, REQ-090: the name of an admonition kind as the writer sees it. */
export const ADMONITION_NAMES = {
  NOTE: "Note",
  TIP: "Tip",
  IMPORTANT: "Important",
  CAUTION: "Caution",
  WARNING: "Warning",
} as const;

export const admonitionName = (label: string): string =>
  ADMONITION_NAMES[label as keyof typeof ADMONITION_NAMES] ?? label;

/** C-11, REQ-090: the name of a box kind as the writer sees it; an admonition box by its label. */
export const boxName = (box: string, label: string | null): string =>
  box === "admonition" && label !== null
    ? admonitionName(label)
    : box === "sidebar"
    ? "Sidebar"
    : "Example";
