import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react"
import {
  blockPlaceholder,
  isBlockChild,
  richTextTree,
  type RichTextAttributes,
  type RichTextBlockChild,
  type RichTextBlockProps,
  type RichTextChild,
  type LocalizedRichTextContent,
  type RichTextContent,
  type RichTextOptions,
} from "@supatype/common/richtext"

/** The components that draw a block, by block type: `{ hero: Hero }`. */
export type RichTextBlocks = { [type: string]: ComponentType<RichTextBlockProps> }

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
}

/** React's names for the attributes whose name differs from HTML's. */
const REACT_NAMES: Readonly<Record<string, string>> = {
  class: "className",
  checked: "defaultChecked",
  colspan: "colSpan",
  rowspan: "rowSpan",
  allowfullscreen: "allowFullScreen",
  referrerpolicy: "referrerPolicy",
}

/** The walker's attributes as React props, in the order the walker set them. */
function reactProps(attributes: RichTextAttributes, key: number): Record<string, unknown> {
  const props: Record<string, unknown> = { key }
  for (const [name, value] of Object.entries(attributes)) props[REACT_NAMES[name] ?? name] = value
  return props
}

/**
 * One block: its component when `blocks` maps the type, else the placeholder. The place to add the
 * visual editor's `data-supatype-block` markers later: a block in a document has no field and
 * index of its own to mark yet.
 */
function blockNode(child: RichTextBlockChild, index: number, blocks: RichTextBlocks | undefined): ReactNode {
  const Component = blocks !== undefined && Object.hasOwn(blocks, child.block.type) ? blocks[child.block.type] : undefined
  if (Component === undefined) return toReactNode(blockPlaceholder(child), index, blocks)
  return <Component key={index} block={child.block} data={child.data} />
}

function toReactNode(child: RichTextChild, index: number, blocks: RichTextBlocks | undefined): ReactNode {
  if (typeof child === "string") return child
  if (isBlockChild(child)) return blockNode(child, index, blocks)
  return createElement(child.tag, reactProps(child.attributes, index), ...child.children.map((c, i) => toReactNode(c, i, blocks)))
}

/**
 * Renders a saved Lexical rich text document as React elements.
 *
 * The document is walked by `richTextTree` from @supatype/common, the same walker the HTML string
 * renderer uses, so both print the same thing. Text becomes React text children, never HTML, and
 * links only keep a safe href. Works in both Server Components and Client Components.
 */
export function RichText(props: RichTextProps): ReactElement | null {
  const { content, className, as: Tag = "div", blocks, ...options } = props
  if (content === null || content === undefined) return null
  const tree = richTextTree(content, options)
  return <Tag {...(className !== undefined && { className })}>{tree.map((child, index) => toReactNode(child, index, blocks))}</Tag>
}
