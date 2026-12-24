import type { ReactElement } from "react"
import {
  richTextTree,
  type RichTextBlockProps,
  type LocalizedRichTextContent,
  type RichTextContent,
  type RichTextOptions,
} from "@supatype/common/richtext"

import { RichTextField } from "./RichTextField.js"
import { toReactNode, type RichTextBlocks } from "./richtext-nodes.js"

export type { RichTextBlocks }

export type { RichTextBlockProps }

/** The document to render, how to wrap it, and the renderer's options: locale, images, embeds. */
export interface RichTextProps extends RichTextOptions {
  /**
   * A saved Lexical document: the editor state (`{ root }`), its root node, a list of nodes, or null.
   * A `Localized<RichText>` value (one document per locale) needs `locale`.
   */
  content: RichTextContent | LocalizedRichTextContent
  /** Optional CSS class applied to the wrapper element. */
  className?: string
  /** Wrapper element tag. Defaults to `"div"`. */
  as?: "div" | "article" | "section" | "aside" | "main"
  /**
   * The component for each block type a document holds, such as `{ hero: Hero }`. A component gets
   * the block as stored and its fields for `locale`; list `locales` for localised fields to resolve.
   * A block with no component prints a labelled placeholder carrying `data-supatype-block-type`.
   */
  blocks?: RichTextBlocks
  /**
   * The column this document is read from, such as `"body"`. Set it and the visual editor can edit
   * the text in place on the page; the site's own components still draw its blocks. Without it the
   * output is plain and the page carries nothing for the editor.
   */
  field?: string
}

/**
 * Renders a saved Lexical rich text document as React elements.
 *
 * The document is walked by `richTextTree` from @supatype/common, the same walker the HTML string
 * renderer uses, so both print the same thing. Text becomes React text children, never HTML, and
 * links only keep a safe href. Works in both Server Components and Client Components.
 */
export function RichText(props: RichTextProps): ReactElement | null {
  const { content, className, as: Tag = "div", blocks, field, ...options } = props
  if (field !== undefined) return <RichTextField {...options} content={content} className={className} as={Tag} blocks={blocks} field={field} />
  if (content === null || content === undefined) return null
  const tree = richTextTree(content, options)
  const nodeOptions = { blocks, marked: false }
  return <Tag {...(className !== undefined && { className })}>{tree.map((child, index) => toReactNode(child, index, nodeOptions))}</Tag>
}
