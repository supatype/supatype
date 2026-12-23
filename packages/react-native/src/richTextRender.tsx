import type { ComponentType, ReactElement, ReactNode } from "react"
import { Image, Linking, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native"
import {
  blockPlaceholderLabel,
  isBlockChild,
  isElementChild,
  type RichTextBlockChild,
  type RichTextBlockProps,
  type RichTextChild,
  type RichTextElement,
} from "@supatype/common/richtext"
import { embedPageUrl } from "@supatype/types/lexical"
import { defaultRichTextStyles, type RichTextNativeStyles } from "./richTextStyles.js"

/** The components that draw a block, by block type: `{ hero: Hero }`. */
export type RichTextBlocks = { [type: string]: ComponentType<RichTextBlockProps> }

/** What every element needs to know about where it is drawn. */
export interface RenderContext {
  overrides: Partial<RichTextNativeStyles>
  /** True inside a table's header cell, so its words print bold. */
  header: boolean
  /** The component for each block type; a type with none prints a placeholder. */
  blocks?: RichTextBlocks | undefined
}

type TextKey = "paragraph" | "heading1" | "heading2" | "heading3" | "heading4" | "heading5" | "heading6"
  | "codeBlockText" | "inlineCode" | "listMarker" | "link" | "headerCellText" | "embedLink" | "figureCaption"
  | "bold" | "italic" | "underline" | "strikethrough" | "highlight" | "subscript" | "superscript"
type ViewKey = "blockPlaceholder" | "quote" | "codeBlock" | "list" | "listItem" | "table" | "tableRow" | "tableCell" | "headerCell" | "divider"

const HEADING_KEYS: Readonly<Record<string, TextKey>> = {
  h1: "heading1", h2: "heading2", h3: "heading3", h4: "heading4", h5: "heading5", h6: "heading6",
}

/** The text tags that only style their words. */
const FORMAT_KEYS: Readonly<Record<string, TextKey>> = {
  strong: "bold", em: "italic", u: "underline", s: "strikethrough", sub: "subscript", sup: "superscript",
  mark: "highlight", code: "inlineCode",
}

const INLINE_TAGS: ReadonlySet<string> = new Set(["a", "br", "span", "input", ...Object.keys(FORMAT_KEYS)])
const TEXT_TRANSFORMS: Readonly<Record<string, TextStyle["textTransform"]>> = {
  lowercase: "lowercase", uppercase: "uppercase", capitalize: "capitalize",
}
const ALIGNMENTS: Readonly<Record<string, TextStyle["textAlign"]>> = {
  left: "left", start: "left", center: "center", right: "right", end: "right", justify: "justify",
}
const INDENT = /^calc\((\d+) \* 40px\)$/
/** One indent step of a paragraph, in points: the web's 40px step is wide for a phone. */
const INDENT_STEP = 24
/** The height of an image that saved no size, so it still shows. */
const UNSIZED_IMAGE_HEIGHT = 200

function textStyle(context: RenderContext, key: TextKey): StyleProp<TextStyle> {
  return [defaultRichTextStyles[key], context.overrides[key]]
}

function viewStyle(context: RenderContext, key: ViewKey): StyleProp<ViewStyle> {
  return [defaultRichTextStyles[key], context.overrides[key]]
}

/** Opens a link the walker already vetted. A device with nothing to open it must not crash the screen. */
async function openLink(href: string): Promise<void> {
  try {
    await Linking.openURL(href)
  } catch {
    // No app handles this address (a tel: link on a tablet, say). The words stay readable.
  }
}

function isElement(child: RichTextChild): child is RichTextElement {
  return isElementChild(child)
}

function renderInlineChildren(children: readonly RichTextChild[], context: RenderContext): ReactNode[] {
  return children.map((child, index) => renderInline(child, index, context))
}

function spanStyle(element: RichTextElement): StyleProp<TextStyle> {
  const transform = TEXT_TRANSFORMS[element.attributes.style?.textTransform ?? ""]
  return transform !== undefined ? { textTransform: transform } : undefined
}

function renderLink(element: RichTextElement, key: number, context: RenderContext): ReactElement {
  const href = element.attributes.href
  return (
    <Text key={key} accessibilityRole="link" style={textStyle(context, "link")} {...(href !== undefined && { onPress: () => void openLink(href) })}>
      {renderInlineChildren(element.children, context)}
    </Text>
  )
}

function renderInline(child: RichTextChild, key: number, context: RenderContext): ReactNode {
  if (typeof child === "string") return child
  if (isBlockChild(child)) return null
  if (child.tag === "br") return "\n"
  if (child.tag === "input") return null
  if (child.tag === "a") return renderLink(child, key, context)
  const formatKey = FORMAT_KEYS[child.tag]
  const style = formatKey !== undefined ? textStyle(context, formatKey) : spanStyle(child)
  return <Text key={key} style={style}>{renderInlineChildren(child.children, context)}</Text>
}

/** Alignment, indent and direction the document saved on a paragraph or heading. */
function blockTextStyle(element: RichTextElement): TextStyle {
  const { style, dir } = element.attributes
  const align = ALIGNMENTS[style?.textAlign ?? ""]
  const indent = INDENT.exec(style?.paddingInlineStart ?? "")?.[1]
  return {
    ...(align !== undefined && { textAlign: align }),
    ...(indent !== undefined && { paddingLeft: Number(indent) * INDENT_STEP }),
    ...(dir !== undefined && { writingDirection: dir }),
  }
}

function renderTextBlock(element: RichTextElement, key: number, context: RenderContext, base: TextKey): ReactElement {
  const header = context.header ? textStyle(context, "headerCellText") : undefined
  return (
    <Text key={key} style={[textStyle(context, base), header, blockTextStyle(element)]}>
      {renderInlineChildren(element.children, context)}
    </Text>
  )
}

/**
 * One block: its component when `blocks` maps the type, else a labelled placeholder. The place to
 * add the visual editor's markers later: React Native has no DOM for them, so none are wired.
 */
function renderBlockChild(child: RichTextBlockChild, key: number, context: RenderContext): ReactNode {
  const { type } = child.block
  const blocks = context.blocks
  const Component = blocks !== undefined && Object.hasOwn(blocks, type) ? blocks[type] : undefined
  if (Component !== undefined) return <Component key={key} block={child.block} data={child.data} />
  const label = blockPlaceholderLabel(type)
  return (
    <View key={key} testID={`supatype-block-${type}`} accessibilityLabel={label} style={viewStyle(context, "blockPlaceholder")}>
      <Text style={textStyle(context, "paragraph")}>{label}</Text>
    </View>
  )
}

/**
 * Children that may mix words and blocks (a list item holds words and a nested list). A run of
 * words becomes one Text, since React Native only draws text inside a Text.
 */
export function renderMixed(children: readonly RichTextChild[], context: RenderContext): ReactNode[] {
  const out: ReactNode[] = []
  let run: RichTextChild[] = []
  const flush = (): void => {
    if (run.length === 0) return
    out.push(<Text key={out.length} style={textStyle(context, "paragraph")}>{renderInlineChildren(run, context)}</Text>)
    run = []
  }
  for (const child of children) {
    if (isBlockChild(child)) {
      flush()
      out.push(renderBlockChild(child, out.length, context))
    } else if (!isElement(child) || INLINE_TAGS.has(child.tag)) run.push(child)
    else {
      flush()
      out.push(renderBlock(child, out.length, context))
    }
  }
  flush()
  return out
}

function renderQuote(element: RichTextElement, key: number, context: RenderContext): ReactElement {
  return <View key={key} style={viewStyle(context, "quote")}>{renderMixed(element.children, context)}</View>
}

/** The words of a code block: its code element's text, with the newlines the walker kept. */
function plainText(children: readonly RichTextChild[]): string {
  return children.map((child) => (isElement(child) ? plainText(child.children) : child)).join("")
}

function renderCodeBlock(element: RichTextElement, key: number, context: RenderContext): ReactElement {
  return (
    <View key={key} style={viewStyle(context, "codeBlock")}>
      <Text style={textStyle(context, "codeBlockText")}>{plainText(element.children)}</Text>
    </View>
  )
}

/** The marker in front of a list item, or undefined for the item that only holds a nested list. */
function markerFor(item: RichTextElement, ordered: boolean, number: number): string | undefined {
  if (item.attributes.style?.listStyleType === "none") return undefined
  const checkbox = item.children.find((c): c is RichTextElement => isElement(c) && c.tag === "input")
  if (checkbox !== undefined) return checkbox.attributes.checked === true ? "\u2611" : "\u2610"
  return ordered ? `${number}.` : "\u2022"
}

function renderListItem(item: RichTextElement, marker: string | undefined, key: number, context: RenderContext): ReactElement {
  return (
    <View key={key} style={viewStyle(context, "listItem")}>
      {marker !== undefined && <Text style={textStyle(context, "listMarker")}>{marker}</Text>}
      <View style={{ flex: 1 }}>{renderMixed(item.children, context)}</View>
    </View>
  )
}

function renderList(element: RichTextElement, key: number, context: RenderContext): ReactElement {
  const ordered = element.tag === "ol"
  let next = element.attributes.start ?? 1
  const items = element.children.filter(isElement).map((item, index) => {
    const number = item.attributes.value ?? next
    next = number + 1
    return renderListItem(item, markerFor(item, ordered, number), index, context)
  })
  return <View key={key} style={viewStyle(context, "list")}>{items}</View>
}

function renderCell(cell: RichTextElement, key: number, context: RenderContext): ReactElement {
  const header = cell.tag === "th"
  const span = cell.attributes.colspan
  return (
    <View key={key} style={[viewStyle(context, "tableCell"), header ? viewStyle(context, "headerCell") : undefined, span !== undefined && { flex: span }]}>
      {renderMixed(cell.children, { ...context, header })}
    </View>
  )
}

function renderTable(element: RichTextElement, key: number, context: RenderContext): ReactElement {
  const rows = element.children.filter(isElement).flatMap((section) => section.children.filter(isElement))
  return (
    <View key={key} style={viewStyle(context, "table")}>
      {rows.map((row, index) => (
        <View key={index} style={viewStyle(context, "tableRow")}>
          {row.children.filter(isElement).map((cell, cellIndex) => renderCell(cell, cellIndex, context))}
        </View>
      ))}
    </View>
  )
}

function renderImage(element: RichTextElement, key: number, context: RenderContext): ReactNode {
  const { src, alt, width, height } = element.attributes
  if (src === undefined) return null
  const size = width !== undefined && height !== undefined ? { aspectRatio: width / height } : { height: UNSIZED_IMAGE_HEIGHT }
  return <Image key={key} source={{ uri: src }} accessibilityLabel={alt ?? ""} style={[defaultRichTextStyles.image, size, context.overrides.image]} />
}

/**
 * An embed is a link that opens the video's own page, such as a YouTube watch page, since React
 * Native has no frame to play it in and the frame address suits a phone browser badly.
 */
function renderEmbed(element: RichTextElement, key: number, context: RenderContext): ReactNode {
  const { src, title } = element.attributes
  if (src === undefined) return null
  const page = embedPageUrl(src) ?? src
  return (
    <Text key={key} accessibilityRole="link" style={textStyle(context, "embedLink")} onPress={() => void openLink(page)}>
      {title ?? src}
    </Text>
  )
}

function renderBlock(element: RichTextElement, key: number, context: RenderContext): ReactNode {
  const heading = HEADING_KEYS[element.tag]
  if (heading !== undefined) return renderTextBlock(element, key, context, heading)
  switch (element.tag) {
    case "p": return renderTextBlock(element, key, context, "paragraph")
    case "figcaption": return renderTextBlock(element, key, context, "figureCaption")
    case "blockquote": return renderQuote(element, key, context)
    case "ul":
    case "ol": return renderList(element, key, context)
    case "pre": return renderCodeBlock(element, key, context)
    case "table": return renderTable(element, key, context)
    case "hr": return <View key={key} style={viewStyle(context, "divider")} />
    case "img": return renderImage(element, key, context)
    case "iframe": return renderEmbed(element, key, context)
    default: return <View key={key}>{renderMixed(element.children, context)}</View>
  }
}
