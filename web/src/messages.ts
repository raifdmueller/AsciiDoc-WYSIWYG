/** Message catalogue (spec R0, chapter 7). Only these texts reach the writer (BR-06). */
export const MESSAGES = {
  "M-01": "The editor cannot reach the document server. Please ask your administrator to start it.",
  "M-03": "This link is no longer valid. Please ask your administrator for a new link.",
} as const;

export type MessageId = keyof typeof MESSAGES;
