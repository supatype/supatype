// The optional editors of `@supatype/react/auto`: `@supatype/react/auto/editors`. This is the one
// entry that reaches CodeMirror and Lexical, so an app that never imports it builds without either
// installed. Each editor stays behind a dynamic import and loads the first time an input that
// needs it is drawn.
import type { AutoEditors } from "./inputs/editors/context.js"
import { lazyEditor } from "./inputs/editors/lazy.js"
import { CODE_EDITOR_NEEDS, RICH_TEXT_NEEDS } from "./inputs/editors/needs.js"

/**
 * CodeMirror for the code, JSON and XML inputs and Lexical for rich text. Pass it to the provider:
 * `<AutoPartsProvider editors={editors}>`. Each needs its own optional packages installed; one that
 * is missing is said once in the console and its input shows a plain text box.
 */
export const editors: AutoEditors = {
  code: lazyEditor(async () => (await import("./inputs/editors/code-editor.js")).FramedCodeEditor, CODE_EDITOR_NEEDS),
  richText: lazyEditor(async () => (await import("./inputs/editors/rich-text-editor.js")).RichTextEditor, RICH_TEXT_NEEDS),
}

export type { AutoEditors } from "./inputs/editors/context.js"
