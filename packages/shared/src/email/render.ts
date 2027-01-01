/**
 * Draws an email from a saved design, as HTML, plain text and a subject. The server's
 * `internal/emailrender` draws the same bytes from the same design.
 */
import { isJsonObject } from "../json.js"
import { COMPILED_BLOCKS, compileBlocks, EMAIL_BLOCKS, EMAIL_FONTS, EMAIL_LIMITS, FRAME, ROW, type CompiledBlock, type EmailBlockDefinition } from "./blocks.js"
import { EmailRenderError } from "./errors.js"
import { Filled, fillPieces, fillTemplate, Output, type Context, type Data, type Mode } from "./fill.js"
import type { TemplateNode } from "./template.js"
import { escapeHtml, oneLine, trimEdges, valueText, type PictureUrl } from "./values.js"

export interface RenderOptions {
  /** The merge tags this email may use. Any other name stops the render. */
  tags: readonly string[]
  /** The record's value for each tag. A missing one fills as nothing. */
  values: Readonly<Record<string, unknown>>
  /** The public address of a stored picture, or null where there is none. */
  pictureUrl: PictureUrl
  /** Keeps the marks Galley reads and leaves merge tags as typed. Never set when sending. */
  editing?: boolean
  /** Blocks beside the built in ones. A name of theirs takes the place of a built in one. */
  blocks?: readonly EmailBlockDefinition[]
}

export interface RenderedEmail {
  subject: string
  html: string
  text: string
}

interface Render {
  context: Context
  blocks: ReadonlyMap<string, CompiledBlock>
  /** What the renderer itself tells every template. It wins over a setting of the same name. */
  shared: Data
  html: Output
  text: Output
}

const object = (value: unknown, what: string): Data => {
  if (value === undefined || value === null) return {}
  if (!isJsonObject(value)) throw new EmailRenderError("bad_design", what)
  return value
}

function mergeReader({ tags, values }: RenderOptions): (name: string) => string {
  const read = new Map<string, string>()
  return (name) => {
    if (!tags.includes(name)) throw new EmailRenderError("unknown_merge_tag", name)
    const known = read.get(name)
    if (known !== undefined) return known
    const text = valueText(Object.hasOwn(values, name) ? values[name] : undefined, name, EMAIL_LIMITS.outputBytes)
    read.set(name, text)
    return text
  }
}

function subjectOf(value: unknown, context: Context): string {
  if (value !== undefined && value !== null && typeof value !== "string") throw new EmailRenderError("bad_design", "subject")
  const output = new Output(EMAIL_LIMITS.subjectBytes)
  const typed = valueText(value, "subject", EMAIL_LIMITS.outputBytes)
  fillPieces(output, [{ kind: "text", value: typed }], context, "text")
  return trimEdges(oneLine(output.toString()))
}

/** The email's own settings, as every template reads them. */
function sharedSettings(settings: Data): Data {
  const { background, font, width } = settings
  const size = typeof width === "number" && Number.isInteger(width) && width >= 480 && width <= 680 ? width : 600
  const family = typeof font === "string" && Object.hasOwn(EMAIL_FONTS, font) ? EMAIL_FONTS[font] : EMAIL_FONTS["arial"]
  return {
    emailBackground: background,
    emailWidth: size,
    contentWidth: size - 64,
    columnWidth: Math.floor((size - 64) / 2),
    emailFont: family,
  }
}

function add(render: Render, output: Output, nodes: readonly TemplateNode[], data: Data, mode: Mode): void {
  fillPieces(output, fillTemplate(nodes, data, render.context), render.context, mode)
}

/** The row's opening, carrying the marks Galley reads while editing. */
function openRow(render: Render, data: Data, index: number, label: string): void {
  const row = new Output(EMAIL_LIMITS.outputBytes)
  add(render, row, ROW.before, data, "html")
  const mark = render.context.editing ? ` data-supatype-block="${index}" data-supatype-block-type="${escapeHtml(label)}"` : ""
  render.html.add(row.toString().replace("<table", () => `<table${mark}`))
}

function addText(render: Render, nodes: readonly TemplateNode[], data: Data): void {
  const part = new Output(EMAIL_LIMITS.outputBytes)
  add(render, part, nodes, data, "text")
  const text = trimEdges(part.toString())
  if (text !== "") render.text.add(render.text.empty ? text : `\n\n${text}`)
}

function renderBlock(render: Render, entry: unknown, index: number): void {
  if (!isJsonObject(entry)) throw new EmailRenderError("bad_design", "blocks")
  const type = typeof entry["type"] === "string" ? entry["type"] : ""
  const block = render.blocks.get(type)
  // An unknown block is never left out of a sent email. While editing it keeps its place.
  if (block === undefined && !render.context.editing) throw new EmailRenderError("unknown_block", type)
  const data = { ...object(entry["data"], "data"), ...render.shared }
  openRow(render, data, index, block?.label ?? type)
  if (block !== undefined) add(render, render.html, block.html, data, "html")
  add(render, render.html, ROW.after, data, "html")
  if (block !== undefined) addText(render, block.text, data)
}

function blockList(value: unknown): readonly unknown[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new EmailRenderError("bad_design", "blocks")
  if (value.length > EMAIL_LIMITS.blocks) throw new EmailRenderError("too_many_blocks", String(value.length))
  return value
}

export function renderEmail(design: unknown, options: RenderOptions): RenderedEmail {
  const { subject: typedSubject, settings, blocks } = object(design, "design")
  const context: Context = {
    editing: options.editing === true,
    pictureUrl: options.pictureUrl,
    maxBytes: EMAIL_LIMITS.outputBytes,
    mergeValue: mergeReader(options),
  }
  const list = blockList(blocks)
  const subject = subjectOf(typedSubject, context)
  const render: Render = {
    context,
    blocks: options.blocks === undefined ? COMPILED_BLOCKS : new Map([...COMPILED_BLOCKS, ...compileBlocks(options.blocks)]),
    shared: sharedSettings(object(settings, "settings")),
    html: new Output(EMAIL_LIMITS.outputBytes),
    text: new Output(EMAIL_LIMITS.outputBytes),
  }
  add(render, render.html, FRAME.before, { ...render.shared, subject: new Filled(subject) }, "html")
  list.forEach((entry, index) => { renderBlock(render, entry, index) })
  add(render, render.html, FRAME.after, render.shared, "html")
  return { subject, html: render.html.toString(), text: render.text.toString() }
}
