import { createElement, type ReactElement, type ReactNode } from "react"
import {
  richTextTree,
  type RichTextAttributes,
  type RichTextChild,
  type LocalizedRichTextContent,
  type RichTextContent,
  type RichTextOptions,
} from "@supatype/common/richtext"

export interface RichTextProps {
  /**
   * A saved Lexical document: the editor state (`{ root }`), its root node, a list of nodes, or null.
   * A `Localized<RichText>` value (one document per locale) needs `locale`.
   */
  content: RichTextContent | LocalizedRichTextContent
  /** The locale to render when `content` is a `Localized<RichText>` value. */
  locale?: string
  /** The locale to render instead when `locale` has no document yet: usually the default locale. */
  fallbackLocale?: string
  /**
   * The address to load each image from, for a bucket that is not public: given the image's
   * storage object, return a signed URL. Return undefined to keep the image's own `src`.
   */
  resolveImage?: RichTextOptions["resolveImage"]
  /** Optional CSS class applied to the wrapper element. */
  className?: string
  /** Wrapper element tag. Defaults to `"div"`. */
  as?: "div" | "article" | "section" | "aside" | "main"
}

/** React's names for the attributes whose name differs from HTML's. */
const REACT_NAMES: Readonly<Record<string, string>> = {
  class: "className",
  checked: "defaultChecked",
  colspan: "colSpan",
  rowspan: "rowSpan",
}

/** The walker's attributes as React props, in the order the walker set them. */
function reactProps(attributes: RichTextAttributes, key: number): Record<string, unknown> {
  const props: Record<string, unknown> = { key }
  for (const [name, value] of Object.entries(attributes)) props[REACT_NAMES[name] ?? name] = value
  return props
}

function toReactNode(child: RichTextChild, index: number): ReactNode {
  if (typeof child === "string") return child
  return createElement(child.tag, reactProps(child.attributes, index), ...child.children.map(toReactNode))
}

/**
 * Renders a saved Lexical rich text document as React elements.
 *
 * The document is walked by `richTextTree` from @supatype/common, the same walker the HTML string
 * renderer uses, so both print the same thing. Text becomes React text children, never HTML, and
 * links only keep a safe href. Works in both Server Components and Client Components.
 */
export function RichText({ content, locale, fallbackLocale, resolveImage, className, as: Tag = "div" }: RichTextProps): ReactElement | null {
  if (content === null || content === undefined) return null
  const tree = richTextTree(content, { locale, fallbackLocale, resolveImage })
  return <Tag {...(className !== undefined && { className })}>{tree.map(toReactNode)}</Tag>
}
