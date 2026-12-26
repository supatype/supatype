import type { ReactElement } from "react"
import { View, type StyleProp, type ViewStyle } from "react-native"
import {
  richTextTree,
  type LocalizedRichTextContent,
  type RichTextContent,
  type RichTextOptions,
} from "@supatype/common/richtext"
import { renderMixed, type RichTextBlocks } from "./richTextRender.js"
import type { RichTextNativeStyles } from "./richTextStyles.js"

/** The document to render, how to wrap it, and the renderer's options: locale, images, embeds. */
export interface RichTextProps extends RichTextOptions {
  /**
   * A saved Lexical document: the editor state (`{ root }`), its root node, a list of nodes, or null.
   * A `Localized<RichText>` value (one document per locale) needs `locale`.
   */
  content: RichTextContent | LocalizedRichTextContent
  /** Style for the View that wraps the document. */
  style?: StyleProp<ViewStyle>
  /** A style per kind of element, laid over the defaults. */
  styles?: Partial<RichTextNativeStyles>
  /**
   * The component for each block type a document holds, such as `{ hero: Hero }`. A component gets
   * the block as stored and its fields for `locale`; list `locales` for localised fields to resolve.
   * A block with no component prints a labelled placeholder.
   */
  blocks?: RichTextBlocks
}

/**
 * Renders a saved Lexical rich text document with React Native's View, Text and Image.
 *
 * The document is walked by `richTextTree` from @supatype/common, the same walker the web
 * renderers use, so the same links, images and embeds are kept or dropped. Words are always Text,
 * never markup, and an embed is a tappable link since React Native has no frame to play it in.
 */
export function RichText(props: RichTextProps): ReactElement | null {
  const { content, style, styles, blocks, ...options } = props
  if (content === null || content === undefined) return null
  const tree = richTextTree(content, options)
  return <View {...(style !== undefined && { style })}>{renderMixed(tree, { overrides: styles ?? {}, header: false, blocks })}</View>
}
