/**
 * The two passes. The first fills a template from a block's saved settings and gives back pieces; the
 * second fills merge tags in the pieces that came from something a person typed. It walks them once,
 * so a record value that looks like a tag stays plain text, and neither a template nor a value can
 * form a tag across two pieces.
 */
import { utf8ByteLength } from "../identifier-names.js"
import { EmailRenderError } from "./errors.js"
import type { Condition, Placeholder, TemplateNode } from "./template.js"
import { encodePart, escapeHtml, linkAddress, MERGE_TAG, oneLine, pictureAddress, tagName, valueText, type PictureUrl } from "./values.js"

export interface Context {
  editing: boolean
  pictureUrl: PictureUrl
  maxBytes: number
  /** The text of the merge tag's value. Throws where the email may not use the tag. */
  mergeValue: (name: string) => string
}

/** Text whose merge tags are already filled, so a template writes it without reading them again. */
export class Filled {
  constructor(readonly text: string) {}
}

/**
 * `ready` is finished output and `filled` only needs escaping. The others still hold what a person
 * typed, merge tags and all.
 */
export interface Piece {
  kind: "ready" | "filled" | "text" | "lines" | "url"
  value: string
}

export type Mode = "html" | "text"
export type Data = Readonly<Record<string, unknown>>

const ready = (value: string): Piece => ({ kind: "ready", value })
const own = (data: Data, name: string): unknown => (Object.hasOwn(data, name) ? data[name] : undefined)

function truthy(value: unknown, context: Context): boolean {
  if (Array.isArray(value)) return value.length > 0
  if (typeof value === "object" && value !== null) return pictureAddress(value, context.pictureUrl) !== null
  return value !== undefined && value !== null && value !== false && value !== "" && value !== 0 && value !== 0n
}

/** A setting as a string: anything that is not plain data is treated as unset. */
function setting(value: unknown, name: string, context: Context): string {
  return typeof value === "object" ? "" : valueText(value, name, context.maxBytes)
}

const pick = (value: string, allowed: RegExp, fallback: string): string => (allowed.test(value) ? value : fallback)

function sized(value: string, [fallback = "0", max = "600"]: readonly string[]): string {
  const size = /^[0-9]{1,4}$/.test(value) ? Number(value) : Number.NaN
  return size <= Number(max) ? String(size) : fallback
}

function link(typed: string, context: Context): Piece {
  const address = linkAddress(typed)
  if (address !== null) return { kind: "url", value: address }
  if (context.editing) return ready("#")
  throw new EmailRenderError("bad_link", typed)
}

function place(node: Placeholder, data: Data, context: Context): Piece {
  const value = own(data, node.field)
  if (node.filter === "image") return ready(escapeHtml(pictureAddress(value, context.pictureUrl) ?? ""))
  if (value instanceof Filled && (node.filter === "text" || node.filter === "lines")) return { kind: "filled", value: value.text }
  const typed = setting(value, node.field, context)
  switch (node.filter) {
    case "text": return { kind: "text", value: typed }
    case "lines": return { kind: "lines", value: typed }
    case "url": return link(typed, context)
    case "color": return ready(pick(typed, /^#[0-9a-fA-F]{6}$/, node.args[0] ?? "#18181b"))
    case "align": return ready(pick(typed, /^(left|center|right)$/, node.args[0] ?? "left"))
    case "size": return ready(sized(typed, node.args))
  }
}

function branch(node: Condition, data: Data, context: Context): TemplateNode[] {
  const value = own(data, node.field)
  const shown = node.picture ? pictureAddress(value, context.pictureUrl) !== null : truthy(value, context)
  return shown ? node.then : node.otherwise
}

/** Pass one. A piece is handed on as it is made, so a template cannot pile up more than is written. */
export function* fillTemplate(nodes: readonly TemplateNode[], data: Data, context: Context): Generator<Piece> {
  for (const node of nodes) {
    if (node.kind === "literal") yield ready(context.editing ? node.text : node.text.replace(/ data-supatype-[a-z-]+="[^"]*"/g, ""))
    else if (node.kind === "place") yield place(node, data, context)
    else yield* fillTemplate(branch(node, data, context), data, context)
  }
}

/** Collects output and stops as soon as it is over the limit, before a huge email is built. */
export class Output {
  private readonly parts: string[] = []
  private bytes = 0
  constructor(private readonly maxBytes: number) {}

  add(part: string): void {
    this.bytes += utf8ByteLength(part)
    if (this.bytes > this.maxBytes) throw new EmailRenderError("too_large", "output")
    this.parts.push(part)
  }

  get empty(): boolean {
    return this.bytes === 0
  }

  toString(): string {
    return this.parts.join("")
  }
}

const AS_IS = (value: string): string => value

/** Writes what a person typed, filling its merge tags unless the email is being edited. */
function addTyped(output: Output, typed: string, context: Context, write: (literal: string) => string, writeValue: (value: string) => string): void {
  if (context.editing) return output.add(write(typed))
  let at = 0
  for (const match of typed.matchAll(MERGE_TAG)) {
    output.add(write(typed.slice(at, match.index)))
    output.add(writeValue(context.mergeValue(tagName(match[0]))))
    at = match.index + match[0].length
  }
  output.add(write(typed.slice(at)))
}

function addPiece(output: Output, { kind, value }: Piece, context: Context, mode: Mode): void {
  if (kind === "ready") return output.add(value)
  const escape = mode === "html" ? escapeHtml : AS_IS
  if (kind === "filled") return output.add(escape(value))
  if (kind === "url") return addTyped(output, value, context, escape, (filled) => escape(encodePart(filled)))
  const breaks = mode === "html" && !context.editing ? "<br>" : "\n"
  const shape = kind === "lines" ? (text: string): string => escape(text).replaceAll("\n", breaks) : (text: string): string => escape(oneLine(text))
  addTyped(output, value, context, shape, shape)
}

/** Pass two, into `output`. */
export function fillPieces(output: Output, pieces: Iterable<Piece>, context: Context, mode: Mode): void {
  for (const piece of pieces) addPiece(output, piece, context, mode)
}
