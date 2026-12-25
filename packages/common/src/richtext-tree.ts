/**
 * The one walker over saved Lexical JSON. It turns a document into a small element tree that each
 * renderer (the HTML string here, React elements in @supatype/react) prints without knowing
 * anything about Lexical, so every renderer shows the same thing for the same document.
 *
 * Saved JSON is untrusted: it came out of a database column that any API client can write. Every
 * field is read with a type check, a link's URL is only emitted for a safe scheme, and a node type
 * this walker does not know still shows its words rather than vanishing.
 */

import {
  EMBED_PROVIDER_NAMES,
  EMBED_PROVIDERS,
  embedFrameUrl,
  isEmbedProvider,
  isRecord,
  isSupatypeBlockNode,
  richTextHasContent,
  safeImageSrc,
  SUPATYPE_BLOCK_NODE_TYPE,
  type BlockEntry,
  type ElementFormat,
  type EmbedProvider,
  type SerializedEditorState,
  type SerializedHeadingNode,
  type SerializedLexicalNode,
  type SerializedListNode,
} from "@supatype/types/lexical"

export type RichTextNode = SerializedLexicalNode

/** Anything a `RichText` column holds: the editor state, its root node, or a list of nodes. */
export type RichTextContent = SerializedEditorState | RichTextNode | readonly RichTextNode[] | null | undefined

/** A `Localized<RichText>` column: one document per locale, keyed by locale. */
export type LocalizedRichTextContent = Readonly<Record<string, RichTextContent>>

/** How to render a document. */
export interface RichTextOptions {
  /**
   * The locale to render when the content is a `Localized<RichText>` locale map. Each locale holds a
   * document of its own, with its own images, tables and embeds.
   */
  locale?: string | undefined
  /** The locale to render instead when `locale` has no document yet: usually the default locale. */
  fallbackLocale?: string | undefined
  /**
   * The address to load a stored image from. An image from storage keeps its storage object
   * (`bucket`, `path`) and its public URL (`src`); a page whose bucket is private returns a
   * signed URL here. Return undefined to keep `src`. Whatever comes back must be http, https or a
   * path, or the image is left out. An image linked from another site has no storage object and is
   * not passed here.
   */
  resolveImage?: ((image: RichTextImage) => string | undefined) | undefined
  /**
   * The other sites an image may load from, such as `images.unsplash.com`. When given, a saved
   * image address on any other site is left out, the image's own public URL included, so list your
   * storage host too or give its address through `resolveImage`. Without it any http or https site
   * is allowed.
   */
  imageHosts?: readonly string[] | undefined
  /**
   * The providers an embed may be framed from: `youtube`, `vimeo`, `codesandbox`. Defaults to all
   * three. An embed from any other provider, or one this list leaves out, prints as a plain link.
   */
  embedProviders?: readonly string[] | undefined
  /**
   * The locale codes the project declares. A value inside a block is localised when it is an object
   * whose keys are all in this list; it is then read for `locale`, or `fallbackLocale` when `locale`
   * has nothing. Without this list a block's fields are handed over as saved.
   */
  locales?: readonly string[] | undefined
}

/** A stored image's saved address and the storage object it is. */
export interface RichTextImage {
  src: string
  bucket: string
  path: string
}

export type RichTextTag =
  | "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | "blockquote" | "ul" | "ol" | "li" | "a" | "br"
  | "hr" | "pre" | "code" | "strong" | "em" | "s" | "u" | "sub" | "sup" | "mark" | "span" | "input"
  | "table" | "thead" | "tbody" | "tr" | "th" | "td" | "figure" | "figcaption" | "img" | "div" | "iframe"

export interface RichTextStyle {
  textAlign?: string
  paddingInlineStart?: string
  textTransform?: string
  listStyleType?: string
  aspectRatio?: string
  width?: string
  height?: string
  border?: string
}

export interface RichTextAttributes {
  href?: string
  rel?: string
  target?: string
  title?: string
  dir?: "ltr" | "rtl"
  start?: number
  value?: number
  class?: string
  type?: "checkbox"
  checked?: boolean
  disabled?: boolean
  colspan?: number
  rowspan?: number
  src?: string
  alt?: string
  width?: number
  height?: number
  loading?: "lazy"
  allow?: string
  allowfullscreen?: boolean
  sandbox?: string
  referrerpolicy?: string
  style?: RichTextStyle
  "data-supatype-block-type"?: string
  "aria-hidden"?: "true"
}

export interface RichTextElement {
  tag: RichTextTag
  attributes: RichTextAttributes
  children: RichTextChild[]
}

export type RichTextChild = RichTextElement | RichTextBlockChild | string

type ListType = SerializedListNode["listType"]

interface WalkContext {
  inCode: boolean
  listType: ListType | null
  options: RichTextOptions
}

type NodeRenderer = (node: RichTextNode, context: WalkContext) => RichTextChild[]

/** Text format bits, innermost wrapper first. */
const FORMAT_TAGS: ReadonlyArray<readonly [bit: number, tag: RichTextTag]> = [
  [16, "code"], [32, "sub"], [64, "sup"], [128, "mark"], [8, "u"], [4, "s"], [2, "em"], [1, "strong"],
]

const TEXT_TRANSFORMS: ReadonlyArray<readonly [bit: number, value: string]> = [
  [256, "lowercase"], [512, "uppercase"], [1024, "capitalize"],
]

type HeadingTag = SerializedHeadingNode["tag"]

const HEADING_TAGS: ReadonlySet<string> = new Set<HeadingTag>(["h1", "h2", "h3", "h4", "h5", "h6"])
const ALIGNMENTS: ReadonlySet<string> = new Set<ElementFormat>(["left", "start", "center", "right", "end", "justify"])
const LIST_TYPES: ReadonlySet<string> = new Set<ListType>(["bullet", "number", "check"])
const SAFE_PROTOCOLS: ReadonlySet<string> = new Set(["http", "https", "mailto", "tel", "sms"])
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(["http", "https"])
const LINK_TARGETS: ReadonlySet<string> = new Set(["_blank", "_self", "_parent", "_top"])

function isNode(value: unknown): value is RichTextNode {
  return typeof value === "object" && value !== null && "type" in value && typeof value.type === "string"
}

function isHeadingTag(value: string | undefined): value is HeadingTag {
  return value !== undefined && HEADING_TAGS.has(value)
}

function isListType(value: string | undefined): value is ListType {
  return value !== undefined && LIST_TYPES.has(value)
}

function stringField(node: RichTextNode, key: string): string | undefined {
  const value = node[key]
  return typeof value === "string" ? value : undefined
}

function integerField(node: RichTextNode, key: string): number | undefined {
  const value = node[key]
  return typeof value === "number" && Number.isInteger(value) ? value : undefined
}

function element(tag: RichTextTag, attributes: RichTextAttributes = {}, children: RichTextChild[] = []): RichTextElement {
  return { tag, attributes, children }
}

function walkChildren(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const children: unknown = node.children
  if (!Array.isArray(children)) return []
  return children.flatMap((child: unknown) => (isNode(child) ? walk(child, context) : []))
}

/** Alignment, indent and direction: the attributes every block element shares. */
function blockAttributes(node: RichTextNode): RichTextAttributes {
  const format = stringField(node, "format")
  const indent = integerField(node, "indent")
  const direction = stringField(node, "direction")
  const style: RichTextStyle = {
    ...(format !== undefined && ALIGNMENTS.has(format) && { textAlign: format }),
    ...(indent !== undefined && indent > 0 && { paddingInlineStart: `calc(${indent} * 40px)` }),
  }
  return {
    ...((direction === "ltr" || direction === "rtl") && { dir: direction }),
    ...(Object.keys(style).length > 0 && { style }),
  }
}

function textRun(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const text = stringField(node, "text") ?? ""
  if (text === "") return []
  const format = context.inCode ? 0 : (integerField(node, "format") ?? 0)
  let out: RichTextChild = text
  for (const [bit, value] of TEXT_TRANSFORMS) {
    if (format & bit) out = element("span", { style: { textTransform: value } }, [out])
  }
  for (const [bit, tag] of FORMAT_TAGS) {
    if (format & bit) out = element(tag, {}, [out])
  }
  return [out]
}

function paragraph(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const children = walkChildren(node, context)
  // An empty paragraph keeps its line, as Lexical's own HTML export does.
  return [element("p", blockAttributes(node), children.length > 0 ? children : [element("br")])]
}

function heading(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const tag = stringField(node, "tag")
  if (!isHeadingTag(tag)) return paragraph(node, context)
  return [element(tag, blockAttributes(node), walkChildren(node, context))]
}

function list(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const raw = stringField(node, "listType")
  const listType: ListType = isListType(raw) ? raw : "bullet"
  const start = integerField(node, "start")
  const ordered = listType === "number"
  const attributes: RichTextAttributes = ordered && start !== undefined && start !== 1 ? { start } : {}
  return [element(ordered ? "ol" : "ul", attributes, walkChildren(node, { ...context, listType }))]
}

/** A nested list lives in a list item of its own, which carries no marker and no number. */
function holdsOnlyLists(node: RichTextNode): boolean {
  const children: unknown = node.children
  return Array.isArray(children) && children.length > 0 && children.every((c: unknown) => isNode(c) && c.type === "list")
}

function listItem(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const children = walkChildren(node, context)
  if (holdsOnlyLists(node)) return [element("li", { style: { listStyleType: "none" } }, children)]
  const value = integerField(node, "value")
  const attributes: RichTextAttributes = context.listType === "number" && value !== undefined ? { value } : {}
  if (context.listType !== "check") return [element("li", attributes, children)]
  const checkbox = element("input", { type: "checkbox", ...(node["checked"] === true && { checked: true }), disabled: true })
  return [element("li", attributes, [checkbox, ...children])]
}

/**
 * The URL a link may point at, or undefined when it must not be a link at all. Browsers drop tabs
 * and newlines anywhere in a URL and control characters around it, so `java\tscript:` is checked
 * the way a browser would read it. Anything with a scheme outside the allow list is refused;
 * a URL with no scheme is relative and stays.
 */
export function safeHref(url: string | undefined): string | undefined {
  return urlWithSchemeIn(url, SAFE_PROTOCOLS)
}

/** `url` as a browser reads it, when it is relative or its scheme is in `allowed`. */
function urlWithSchemeIn(url: string | undefined, allowed: ReadonlySet<string>): string | undefined {
  if (url === undefined) return undefined
  const normalized = url.replace(/[\t\n\r]/g, "").replace(/^[\x00-\x20]+|[\x00-\x20]+$/g, "")
  if (normalized === "") return undefined
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(normalized)?.[1]
  if (scheme !== undefined && !allowed.has(scheme.toLowerCase())) return undefined
  return normalized
}

export { safeImageSrc }

function relFor(rel: string | undefined, target: string | undefined): string | undefined {
  const tokens = (rel ?? "").split(/\s+/).filter((token) => token !== "")
  if (target === "_blank") {
    for (const required of ["noopener", "noreferrer"]) if (!tokens.includes(required)) tokens.push(required)
  }
  return tokens.length > 0 ? tokens.join(" ") : undefined
}

function link(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const children = walkChildren(node, context)
  if (node.type === "autolink" && node["isUnlinked"] === true) return children
  const href = safeHref(stringField(node, "url"))
  if (href === undefined) return children
  const requested = stringField(node, "target")
  const target = requested !== undefined && LINK_TARGETS.has(requested) ? requested : undefined
  const rel = relFor(stringField(node, "rel"), target)
  const title = stringField(node, "title")
  const attributes: RichTextAttributes = {
    href,
    ...(rel !== undefined && { rel }),
    ...(target !== undefined && { target }),
    ...(title !== undefined && { title }),
  }
  return [element("a", attributes, children)]
}

function codeBlock(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const language = stringField(node, "language")
  const attributes: RichTextAttributes = language !== undefined && language !== "" ? { class: `language-${language}` } : {}
  const children = walkChildren(node, { ...context, inCode: true, listType: null })
  return [element("pre", {}, [element("code", attributes, children)])]
}

/** Lexical's header bits on a cell: 1 for a header row, 2 for a header column. */
const ROW_HEADER = 1

function headerState(cell: unknown): number {
  return isNode(cell) ? (integerField(cell, "headerState") ?? 0) : 0
}

/** A cell Lexical marked as a header, of its row, its column or both. */
function isHeaderCell(cell: unknown): boolean {
  return headerState(cell) > 0
}

/** A cell in a header row, as against one that heads only its column. */
function isRowHeaderCell(cell: unknown): boolean {
  return (headerState(cell) & ROW_HEADER) !== 0
}

function nodesIn(node: RichTextNode): RichTextNode[] {
  const children: unknown = node.children
  return Array.isArray(children) ? children.filter(isNode) : []
}

/** A span over more than one row or column, when a document written elsewhere has one. */
function spanAttributes(cell: RichTextNode): RichTextAttributes {
  const colspan = integerField(cell, "colSpan")
  const rowspan = integerField(cell, "rowSpan")
  return { ...(colspan !== undefined && colspan > 1 && { colspan }), ...(rowspan !== undefined && rowspan > 1 && { rowspan }) }
}

function tableRow(row: RichTextNode, context: WalkContext, allHeaders: boolean): RichTextElement {
  const cells = nodesIn(row).map((cell) =>
    element(allHeaders || isHeaderCell(cell) ? "th" : "td", spanAttributes(cell), walkChildren(cell, context)),
  )
  return element("tr", {}, cells)
}

/**
 * A table. A first row whose cells include a header cell becomes the `<thead>`; any other header
 * cell is a `<th>` in the body. The editor does not merge cells, but a span written by another
 * client is kept.
 */
function table(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const rows = nodesIn(node).filter((row) => row.type === "tablerow")
  const first = rows[0]
  const headed = first !== undefined && nodesIn(first).some(isRowHeaderCell)
  const head = headed ? [element("thead", {}, [tableRow(first, context, true)])] : []
  const bodyRows = (headed ? rows.slice(1) : rows).map((row) => tableRow(row, context, false))
  return [element("table", {}, [...head, ...(bodyRows.length > 0 ? [element("tbody", {}, bodyRows)] : [])])]
}

function positiveInteger(node: RichTextNode, key: string): number | undefined {
  const value = integerField(node, key)
  return value !== undefined && value > 0 ? value : undefined
}

/**
 * The address `options.resolveImage` gives for a stored image, which the page's own code chose, or
 * else the image's saved address, held to `options.imageHosts`.
 */
function imageSrc(node: RichTextNode, options: RichTextOptions): string | undefined {
  const src = stringField(node, "src") ?? ""
  const bucket = stringField(node, "bucket") ?? ""
  const path = stringField(node, "path") ?? ""
  const resolved = bucket !== "" && path !== "" ? options.resolveImage?.({ src, bucket, path }) : undefined
  return resolved !== undefined ? safeImageSrc(resolved) : safeImageSrc(src, options.imageHosts)
}

/** An image, in a `<figure>` of its own. Left out when its address is not one a page may load. */
function image(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const src = imageSrc(node, context.options)
  if (src === undefined) return []
  const width = positiveInteger(node, "width")
  const height = positiveInteger(node, "height")
  const attributes: RichTextAttributes = {
    src,
    alt: stringField(node, "altText") ?? "",
    ...(width !== undefined && { width }),
    ...(height !== undefined && { height }),
    loading: "lazy",
  }
  return [element("figure", {}, [element("img", attributes)])]
}

const VIDEO_FRAME_STYLE = { aspectRatio: "16 / 9", width: "100%", border: "0" } as const

/** How each provider's frame is drawn: its size, and what it may do. */
const FRAME_ATTRIBUTES: Readonly<Record<EmbedProvider, RichTextAttributes>> = {
  youtube: {
    allow: "accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture",
    allowfullscreen: true,
    style: VIDEO_FRAME_STYLE,
  },
  vimeo: {
    allow: "fullscreen; picture-in-picture",
    allowfullscreen: true,
    style: VIDEO_FRAME_STYLE,
  },
  codesandbox: {
    sandbox: "allow-forms allow-modals allow-popups allow-presentation allow-same-origin allow-scripts",
    style: { width: "100%", height: "500px", border: "0" },
  },
}

/** An embed's address as a plain link, or nothing when the address is not an absolute web page. */
function embedLink(url: string | undefined): RichTextChild[] {
  const href = urlWithSchemeIn(url, WEB_PROTOCOLS)
  if (href === undefined || !/^https?:/i.test(href)) return []
  return [element("p", {}, [element("a", { href, rel: "noopener noreferrer" }, [href])])]
}

/**
 * An embed and its caption in a figure, or the embed alone when the caption is blank. A caption is
 * never printed without the embed it describes.
 */
function embed(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const body = embedBody(node, context)
  const caption = stringField(node, "caption")?.trim() ?? ""
  if (body.length === 0 || caption === "") return body
  return [element("figure", { class: "su-embed-figure" }, [...body, element("figcaption", {}, [caption])])]
}

/**
 * An embed: a frame on the provider's own embed host when the provider is allowed and the address is
 * one of its pages, and a plain link otherwise. The frame's address is built, never the saved one.
 */
function embedBody(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const url = stringField(node, "url")
  const provider = stringField(node, "provider") ?? ""
  const allowed = context.options.embedProviders ?? EMBED_PROVIDERS
  if (url === undefined || !isEmbedProvider(provider) || !allowed.includes(provider)) return embedLink(url)
  const src = embedFrameUrl(url, provider)
  if (src === undefined) return embedLink(url)
  const frame = element("iframe", {
    src,
    title: `${EMBED_PROVIDER_NAMES[provider]} embed`,
    loading: "lazy",
    referrerpolicy: "strict-origin-when-cross-origin",
    ...FRAME_ATTRIBUTES[provider],
  })
  return [element("div", { class: `su-embed su-embed-${provider}` }, [frame])]
}

/** A node type this walker does not know: its words, so nothing written is lost. */
function unknownNode(node: RichTextNode, context: WalkContext): RichTextChild[] {
  if (typeof node["text"] === "string") return textRun(node, context)
  return walkChildren(node, context)
}

/** A block stored in the document, with its fields resolved for the locale being rendered. */
export interface RichTextBlockChild {
  /** The entry as stored: localised fields still hold their `{ en, de }` maps. */
  block: BlockEntry
  /** The entry's fields for the rendered locale. Equal to `block.data` when no locale applies. */
  data: Record<string, unknown>
  /** The block's index among the document root's children. Absent for a block nested deeper. */
  node?: number
}

/** What a renderer's component for a block type receives. */
export interface RichTextBlockProps {
  /** The entry as stored in the document. */
  block: BlockEntry
  /** Its fields with localised values resolved for the rendered locale, falling back to the default. */
  data: Record<string, unknown>
}

/** The components that draw a block, by block type: `{ hero: Hero }`. `C` is a renderer's component type. */
export type RichTextBlockMap<C> = { [type: string]: C }

/** The component `blocks` maps `type` to. Only the map's own keys count, so `constructor` finds nothing. */
export function componentFor<C>(blocks: RichTextBlockMap<C> | undefined, type: string): C | undefined {
  return blocks !== undefined && Object.hasOwn(blocks, type) ? blocks[type] : undefined
}

/** The text a placeholder for a block with no component shows. */
export function blockPlaceholderLabel(type: string): string {
  return `Block: ${type}`
}

/** A localised value: an object with at least one key, every key a locale the project declares. */
function isLocalisedMap(value: unknown, locales: ReadonlySet<string>): value is Record<string, unknown> {
  if (!isRecord(value)) return false
  const keys = Object.keys(value)
  return keys.length > 0 && keys.every((key) => locales.has(key))
}

const isBlank = (value: unknown): boolean => value === undefined || value === null || value === ""

/** The value to show for a locale map: the locale's own when it is not blank, else the fallback's. */
function pickLocalised(map: Record<string, unknown>, locale: string, fallbackLocale: string | undefined): unknown {
  const own = map[locale]
  if (!isBlank(own)) return own
  return fallbackLocale === undefined ? null : (map[fallbackLocale] ?? null)
}

function resolveValue(value: unknown, locale: string, options: RichTextOptions, locales: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) return value.map((item: unknown) => resolveValue(item, locale, options, locales))
  if (isLocalisedMap(value, locales)) {
    return resolveValue(pickLocalised(value, locale, options.fallbackLocale), locale, options, locales)
  }
  if (!isRecord(value)) return value
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) out[key] = resolveValue(inner, locale, options, locales)
  return out
}

/**
 * A block's fields for `options.locale`: every localised value (an object whose keys are all in
 * `options.locales`) becomes the locale's own value, or the `fallbackLocale`'s when it has none,
 * at any depth, so a block nested in a block resolves too. Without a locale or a list of locales
 * nothing is resolved: the walker never guesses which objects are locale maps.
 */
export function resolveBlockData(data: Record<string, unknown>, options: RichTextOptions): Record<string, unknown> {
  const { locale, locales } = options
  if (locale === undefined || locales === undefined || locales.length === 0) return data
  const resolved = resolveValue(data, locale, options, new Set(locales))
  return isRecord(resolved) ? resolved : data
}

/** A block node becomes a block child. A node that is not a well-formed block prints as an unknown node. */
function blockNode(node: RichTextNode, context: WalkContext): RichTextChild[] {
  if (!isSupatypeBlockNode(node)) return unknownNode(node, context)
  return [{ block: node.block, data: resolveBlockData(node.block.data, context.options) }]
}

/** The root's children, each block marked with its index among them: walkChildren flattens, so a block would lose it. */
function rootChildren(node: RichTextNode, context: WalkContext): RichTextChild[] {
  const children: unknown = node.children
  if (!Array.isArray(children)) return []
  return children.flatMap((child: unknown, index) => (isNode(child) ? walk(child, context).map((c) => markRootIndex(c, index)) : []))
}

function markRootIndex(child: RichTextChild, index: number): RichTextChild {
  return isBlockChild(child) ? { ...child, node: index } : child
}

/** A block child, as against an element or a text run. */
export function isBlockChild(child: RichTextChild): child is RichTextBlockChild {
  return typeof child === "object" && "block" in child
}

/** An element child, as against a text run or a block. */
export function isElementChild(child: RichTextChild): child is RichTextElement {
  return typeof child === "object" && "tag" in child
}

/**
 * The element a block with no component prints: a labelled box carrying the block's type. Empty
 * data hides it from a screen reader, since it says nothing.
 */
export function blockPlaceholder(child: RichTextBlockChild): RichTextElement {
  const attributes: RichTextAttributes = {
    "data-supatype-block-type": child.block.type,
    ...(Object.keys(child.data).length === 0 && { "aria-hidden": "true" }),
  }
  return element("div", attributes, [blockPlaceholderLabel(child.block.type)])
}

const RENDERERS: ReadonlyMap<string, NodeRenderer> = new Map<string, NodeRenderer>([
  ["root", rootChildren],
  ["paragraph", paragraph],
  ["heading", heading],
  ["quote", (node, context) => [element("blockquote", blockAttributes(node), walkChildren(node, context))]],
  ["list", list],
  ["listitem", listItem],
  ["link", link],
  ["autolink", link],
  ["code", codeBlock],
  ["text", textRun],
  ["tab", textRun],
  ["code-highlight", textRun],
  ["linebreak", (_node, context) => [context.inCode ? "\n" : element("br")]],
  ["horizontalrule", () => [element("hr")]],
  ["table", table],
  ["image", image],
  ["embed", embed],
  [SUPATYPE_BLOCK_NODE_TYPE, blockNode],
])

function walk(node: RichTextNode, context: WalkContext): RichTextChild[] {
  return (RENDERERS.get(node.type) ?? unknownNode)(node, context)
}

/** A locale map: an object that is neither a document, a node nor a list of nodes. */
function isLocaleMap(content: unknown): content is Readonly<Record<string, unknown>> {
  return typeof content === "object" && content !== null && !Array.isArray(content) && !("root" in content) && !("type" in content)
}

/**
 * The document to render for `locale`: the locale's own when it shows something, otherwise the
 * fallback locale's. A locale whose words were all deleted falls back as one never written does. Content that is not a locale map is returned as it is, so one call serves a localized
 * column and a plain one alike.
 */
export function pickLocale(content: unknown, locale: string | undefined, fallbackLocale?: string | undefined): unknown {
  if (locale === undefined || !isLocaleMap(content)) return content
  const own = content[locale]
  if (richTextHasContent(own)) return own
  return fallbackLocale === undefined ? null : (content[fallbackLocale] ?? null)
}

function topLevelNodes(content: unknown): readonly unknown[] {
  if (typeof content !== "object" || content === null) return []
  if (Array.isArray(content)) return content
  if (isNode(content)) return [content]
  return "root" in content ? [content.root] : []
}

/**
 * Walk a saved document into the element tree every renderer prints.
 *
 * Takes any value, not only a `RichTextContent`: a column holds whatever was written to it, and
 * anything that is not a document prints as nothing. For a `Localized<RichText>` column pass
 * `options.locale`, and `options.fallbackLocale` for a locale with no document yet.
 */
export function richTextTree(content: unknown, options: RichTextOptions = {}): RichTextChild[] {
  const picked = pickLocale(content, options.locale, options.fallbackLocale)
  const top: WalkContext = { inCode: false, listType: null, options }
  return topLevelNodes(picked).flatMap((node) => (isNode(node) ? walk(node, top) : []))
}
