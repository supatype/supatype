import { useEffect, useRef } from "react"
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext"
import type { SerializedEditorState } from "@supatype/types/lexical"
import { nodeTypesOf } from "../document.js"
import { EDITOR_NODE_TYPES } from "../nodes.js"

function isDocument(value: unknown): value is SerializedEditorState {
  return typeof value === "object" && value !== null && "root" in value && typeof value.root === "object" && value.root !== null
}

/** A field with nothing in it yet: the editor opens an empty document. */
function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ""
}

/** Why the editor cannot show `value` faithfully, or null when it can. */
function unreadableReason(value: SerializedEditorState): string | null {
  const unknown = [...nodeTypesOf(value)].filter((type) => !EDITOR_NODE_TYPES.has(type))
  return unknown.length === 0 ? null : `it holds node types the editor does not register: ${unknown.join(", ")}`
}

/**
 * Loads the saved document once, on mount. Tagged `history-merge` so the change listener, which
 * ignores such updates, does not report opening a record as editing it: every record with rich
 * text used to read as changed the moment it opened.
 *
 * A document the editor cannot show faithfully, because it holds a node type the editor does not
 * register (an API client can write any JSON), is not loaded at all. Lexical drops everything from
 * the unknown node on and the editor used to save the rest over the original at the next
 * keystroke. Now `onUnreadable` hears why, and the editor refuses to edit it. The same goes for a
 * value that is not a document at all, such as Markdown text: it used to open as an empty editor,
 * and the first keystroke saved that over it. Only an empty field opens empty.
 */
export function InitialStatePlugin({ value, onUnreadable }: { value: unknown; onUnreadable: (reason: string) => void }): null {
  const [editor] = useLexicalComposerContext()
  const loaded = useRef(false)

  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    if (isEmpty(value)) return
    if (!isDocument(value)) {
      onUnreadable("it is not a rich text document")
      return
    }
    const reason = unreadableReason(value)
    if (reason !== null) {
      onUnreadable(reason)
      return
    }
    try {
      editor.setEditorState(editor.parseEditorState(JSON.stringify(value)), { tag: "history-merge" })
    } catch (err) {
      onUnreadable(err instanceof Error ? err.message : String(err))
    }
  }, [editor, value, onUnreadable])

  return null
}
