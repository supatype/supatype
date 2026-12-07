import React from "react"
import { useAutoEditors } from "./context.js"
import { useLoadedEditor } from "./lazy.js"
import { CODE_EDITOR_NEEDS } from "./needs.js"
import { PlainEditor } from "./PlainEditor.js"
import type { CodeEditorProps } from "./types.js"

/**
 * The text editor of the code, JSON and XML inputs: CodeMirror when the app passed the editors,
 * loaded on first use. While it loads, when it is not installed, and when no editors were passed, a
 * plain text box takes its place.
 */
export function CodeEditorSlot(props: CodeEditorProps): React.ReactElement {
  const Editor = useLoadedEditor(useAutoEditors()?.code, CODE_EDITOR_NEEDS)
  return Editor === null ? <PlainEditor {...props} /> : <Editor {...props} />
}
