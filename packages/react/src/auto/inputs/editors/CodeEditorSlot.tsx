import React from "react"
import { lazyEditor } from "./lazy.js"
import { PlainEditor } from "./PlainEditor.js"
import type { CodeEditorProps } from "./types.js"

const codeEditor = lazyEditor<React.ComponentType<CodeEditorProps>>(
  async () => (await import("./code-editor.js")).FramedCodeEditor,
  { key: "codemirror", problem: "The code, JSON and XML inputs could not load CodeMirror, so they show a plain text box", install: "codemirror @codemirror/state" },
)

/**
 * The text editor of the code, JSON and XML inputs: CodeMirror, loaded on first use. While it
 * loads, and when it is not installed, a plain text box takes its place.
 */
export function CodeEditorSlot(props: CodeEditorProps): React.ReactElement {
  const { editor: Editor } = codeEditor.useEditor()
  return Editor === null ? <PlainEditor {...props} /> : <Editor {...props} />
}
