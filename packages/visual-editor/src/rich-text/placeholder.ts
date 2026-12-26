import { $getRoot, $isParagraphNode, type LexicalEditor } from "lexical"

/** The attribute on a mount whose document holds nothing, which the page theme draws the placeholder by. */
export const EMPTY_ATTRIBUTE = "data-supatype-empty"

/** The custom property the placeholder's text is handed to the page theme in. */
export const PLACEHOLDER_PROPERTY = "--supatype-placeholder"

/** True when the document is one empty paragraph, or nothing. */
function isEmpty(editor: LexicalEditor): boolean {
  return editor.getEditorState().read(() => {
    const children = $getRoot().getChildren()
    const only = children[0]
    return children.length === 0 || (children.length === 1 && only !== undefined && $isParagraphNode(only) && only.getChildrenSize() === 0)
  })
}

/**
 * Show `text` faded in an empty mount. The editor draws no placeholder over an element it did not
 * render, so the page theme does, from a mark on the site's own element. Returns the way to stop.
 */
export function showPlaceholder(element: HTMLElement, editor: LexicalEditor, text: string): () => void {
  element.style.setProperty(PLACEHOLDER_PROPERTY, JSON.stringify(text))
  const mark = (): void => { element.toggleAttribute(EMPTY_ATTRIBUTE, isEmpty(editor)) }
  const stop = editor.registerUpdateListener(mark)
  mark()
  return () => {
    stop()
    element.removeAttribute(EMPTY_ATTRIBUTE)
    element.style.removeProperty(PLACEHOLDER_PROPERTY)
  }
}
