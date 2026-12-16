/** Message catalogue (spec R0, chapter 7). Only these texts reach the writer (BR-06). */
export const MESSAGES = {
  "M-01": "The editor cannot reach the document server. Please ask your administrator to start it.",
  "M-02": "This document cannot be found.",
  "M-03": "This link is no longer valid. Please ask your administrator for a new link.",
  "M-04": "This document contains nothing you can edit yet.",
  "M-05": "This part cannot be edited yet.",
  "M-06": "New paragraphs will be possible in a later version.",
  "M-11": "The editor cannot open this document.",
} as const;

export type MessageId = keyof typeof MESSAGES;
