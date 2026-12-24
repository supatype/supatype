import React from "react"
import { RichTextEditor, type RenderBlock } from "@supatype/editor"
import type { SerializedEditorState } from "@supatype/editor/document"
import type { LexicalEditor } from "lexical"
import { PAGE_THEME } from "./page-theme.js"

/** The point of the page a plus was pressed at, in viewport pixels. */
export interface InsertPoint {
  x: number
  y: number
}

export interface PageRichTextProps {
  /** The site's own element: the editor makes it the text. */
  element: HTMLElement
  /** Where the editor places its bars and menus: inside the chrome host's shadow root. */
  portalRoot: ShadowRoot
  documentKey: string
  value: unknown
  placeholder: string
  onChange: (json: SerializedEditorState) => void
  onEditor: (editor: LexicalEditor) => void
  onInsertRequest: (index: number, at: InsertPoint) => void
  renderBlock: RenderBlock
}

/** The editor over a site's rich text: the site's element is the text, and everything else is chrome in a shadow root. */
export function PageRichText(props: PageRichTextProps): React.ReactElement {
  const { element, portalRoot, value, onChange, onEditor, onInsertRequest, documentKey, placeholder, renderBlock } = props
  return (
    <RichTextEditor
      variant="page"
      rootElement={element}
      portalRoot={portalRoot}
      value={value}
      onChange={onChange}
      onEditor={onEditor}
      onInsertRequest={onInsertRequest}
      documentKey={documentKey}
      placeholder={placeholder}
      theme={PAGE_THEME}
      renderBlock={renderBlock}
    />
  )
}
