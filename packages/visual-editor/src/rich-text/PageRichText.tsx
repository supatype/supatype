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
  portalRoot: HTMLElement
  documentKey: string
  value: unknown
  placeholder: string
  onChange: (json: SerializedEditorState) => void
  onEditor: (editor: LexicalEditor) => void
  onInsertRequest: (index: number, at: InsertPoint) => void
  renderBlock: RenderBlock
}

/**
 * The props the editor takes for the page variant: its text root, its chrome root, and the editor
 * and insert callbacks. They are passed untyped on purpose, in this one place, until the editor
 * package's own types for them are the ones this file compiles against.
 */
function pageEditorProps({ element, portalRoot, onEditor, onInsertRequest }: PageRichTextProps): Record<string, unknown> {
  return { variant: "page", rootElement: element, portalRoot, onEditor, onInsertRequest }
}

/** The editor over a site's rich text: the site's element is the text, and everything else is chrome in a shadow root. */
export function PageRichText(props: PageRichTextProps): React.ReactElement {
  const { value, onChange, documentKey, placeholder, renderBlock } = props
  return (
    <RichTextEditor
      value={value}
      onChange={onChange}
      documentKey={documentKey}
      placeholder={placeholder}
      toolbar="floating"
      theme={PAGE_THEME}
      renderBlock={renderBlock}
      {...pageEditorProps(props)}
    />
  )
}
