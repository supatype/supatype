import { createElement, type ComponentType, type ReactNode } from "react"
import {
  blockPlaceholder,
  componentFor,
  isBlockChild,
  type RichTextAttributes,
  type RichTextBlockChild,
  type RichTextBlockMap,
  type RichTextBlockProps,
  type RichTextChild,
} from "@supatype/common/richtext"

/** The components that draw a block, by block type: `{ hero: Hero }`. */
export type RichTextBlocks = RichTextBlockMap<ComponentType<RichTextBlockProps>>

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
 * Whether to mark the blocks of a document for the visual editor. Marked output carries
 * `data-supatype-node` (the block's index among the root's children) and `data-supatype-block-type`,
 * so the editor can find and select a block. Unmarked output is what a site without the editor gets.
 */
export interface NodeOptions {
  blocks: RichTextBlocks | undefined
  marked: boolean
}

/** The block's markers, or none when it is nested below the root and has no index of its own. */
function markers(child: RichTextBlockChild): Record<string, string | number> {
  return child.node === undefined ? {} : { "data-supatype-node": child.node, "data-supatype-block-type": child.block.type }
}

/** The placeholder a block with no component prints, with its node index when marked. */
function placeholderNode(child: RichTextBlockChild, index: number, marked: boolean): ReactNode {
  const placeholder = blockPlaceholder(child)
  const extra = marked && child.node !== undefined ? { "data-supatype-node": child.node } : {}
  return createElement(placeholder.tag, { ...reactProps(placeholder.attributes, index), ...extra }, ...placeholder.children.map((c, i) => toReactNode(c, i, { blocks: undefined, marked })))
}

/** A block's component, or its placeholder. Marked, a component sits in a wrapper that adds no box of its own. */
export function blockNode(child: RichTextBlockChild, index: number, options: NodeOptions): ReactNode {
  const Component = componentFor(options.blocks, child.block.type)
  if (Component === undefined) return placeholderNode(child, index, options.marked)
  const drawn = <Component key={index} block={child.block} data={child.data} />
  if (!options.marked || child.node === undefined) return drawn
  return <div key={index} style={{ display: "contents" }} {...markers(child)}>{drawn}</div>
}

/** One walked child as a React node. */
export function toReactNode(child: RichTextChild, index: number, options: NodeOptions): ReactNode {
  if (typeof child === "string") return child
  if (isBlockChild(child)) return blockNode(child, index, options)
  return createElement(child.tag, reactProps(child.attributes, index), ...child.children.map((c, i) => toReactNode(c, i, options)))
}

/** A block child as the slot draws it: its component, or the placeholder. Never wrapped, the slot is the wrapper. */
export function slotNode(child: RichTextBlockChild, blocks: RichTextBlocks | undefined): ReactNode {
  return blockNode({ block: child.block, data: child.data }, 0, { blocks, marked: false })
}
