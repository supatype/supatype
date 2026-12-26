import { createContext, useContext } from "react"
import { $getNodeByKey, type LexicalEditor, type NodeKey } from "lexical"
import type { InsertMenuRequest } from "../dialog-commands.js"

/** Where a host asked to be told an insert was wanted: root index `index`, with the menu at `at` on the window. */
export type InsertRequestHandler = (index: number, at: { x: number; y: number }) => void

const InsertRequestContext = createContext<InsertRequestHandler | undefined>(undefined)

export const InsertRequestProvider = InsertRequestContext.Provider

/** The host's insert handler, or undefined when the editor opens its own menu. */
export function useInsertRequest(): InsertRequestHandler | undefined {
  return useContext(InsertRequestContext)
}

/**
 * Tells `handler` where an insert is wanted: the root index the new block goes at (after the block
 * for `after`, at it for `caret`) and the window point at the block's left edge, under it.
 */
export function requestInsert(editor: LexicalEditor, request: Pick<InsertMenuRequest, "key" | "place">, handler: InsertRequestHandler): void {
  const index = editor.getEditorState().read(() => $getNodeByKey(request.key)?.getIndexWithinParent() ?? null)
  if (index === null) return
  const rect = editor.getElementByKey(request.key)?.getBoundingClientRect()
  handler(request.place === "after" ? index + 1 : index, { x: rect?.left ?? 0, y: rect?.bottom ?? 0 })
}
