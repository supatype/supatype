import type { EditorNeeds } from "./lazy.js"

/** What is said when the code, JSON and XML inputs have no CodeMirror: one declaration for both ways it can be missing. */
export const CODE_EDITOR_NEEDS: EditorNeeds = {
  feature: "codemirror",
  problem: "The code, JSON and XML inputs show a plain text box instead of CodeMirror",
}

/** What is said when the rich text input has no Lexical. */
export const RICH_TEXT_NEEDS: EditorNeeds = {
  feature: "lexical",
  problem: "The rich text input shows a plain text box instead of Lexical",
}
