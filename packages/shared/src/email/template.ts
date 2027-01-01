/**
 * The template language: a small part of Handlebars. `{{field}}`, `{{#if field}}…{{else}}…{{/if}}`
 * and a fixed list of filters. There is no raw output, no helper, no partial and no loop, so a
 * template cannot run code or run for ever. `internal/emailrender` in the server parses the same way.
 */
import { utf8ByteLength } from "../identifier-names.js"
import { EmailRenderError } from "./errors.js"

export const FILTER_NAMES = ["text", "lines", "url", "image", "color", "align", "size"] as const
export type FilterName = (typeof FILTER_NAMES)[number]

export interface Placeholder {
  kind: "place"
  filter: FilterName
  field: string
  /** The literal arguments after the field: a fallback, and for `size` also a maximum. */
  args: readonly string[]
}
export interface Condition {
  kind: "if"
  field: string
  /** The branch draws the field as a picture, so it is only true of a picture that can be shown. */
  picture: boolean
  then: TemplateNode[]
  otherwise: TemplateNode[]
}
export type TemplateNode = { kind: "literal"; text: string } | Placeholder | Condition

interface OpenIf {
  node: Condition
  inElse: boolean
}
interface Parser {
  root: TemplateNode[]
  open: OpenIf[]
  maxDepth: number
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const ARGUMENTS: Partial<Record<FilterName, readonly RegExp[]>> = {
  color: [/^"#[0-9a-fA-F]{6}"$/],
  align: [/^"(left|center|right)"$/],
  size: [/^[0-9]{1,4}$/, /^[0-9]{1,4}$/],
}

const refuse = (what: string): EmailRenderError => new EmailRenderError("bad_template", what)
const isFilter = (name: string): name is FilterName => FILTER_NAMES.some((filter) => filter === name)

function fieldName(token: string | undefined, tag: string): string {
  if (token === undefined || !NAME.test(token) || token === "else" || token === "if") throw refuse(tag)
  return token
}

function placeholder(tokens: readonly string[], tag: string): Placeholder {
  const [first = "", second, ...args] = tokens
  if (second === undefined) return { kind: "place", filter: "text", field: fieldName(first, tag), args: [] }
  if (!isFilter(first) || first === "text") throw refuse(tag)
  const allowed = ARGUMENTS[first] ?? []
  if (args.length > allowed.length || !args.every((arg, index) => allowed[index]?.test(arg) === true)) throw refuse(tag)
  return { kind: "place", filter: first, field: fieldName(second, tag), args: args.map((arg) => arg.replaceAll('"', "")) }
}

function current(parser: Parser): TemplateNode[] {
  const top = parser.open.at(-1)
  if (top === undefined) return parser.root
  return top.inElse ? top.node.otherwise : top.node.then
}

function openIf(parser: Parser, tokens: readonly string[], tag: string): void {
  if (tokens.length !== 2) throw refuse(tag)
  const node: Condition = { kind: "if", field: fieldName(tokens[1], tag), picture: false, then: [], otherwise: [] }
  current(parser).push(node)
  parser.open.push({ node, inElse: false })
  if (parser.open.length > parser.maxDepth) throw refuse("too many nested {{#if}}")
}

function readTag(parser: Parser, tag: string): void {
  const tokens = tag.split(" ").filter((token) => token !== "")
  const [first] = tokens
  const top = parser.open.at(-1)
  if (first === "#if") return openIf(parser, tokens, tag)
  const alone = tokens.length === 1 ? first : undefined
  if (alone === "else") {
    if (top === undefined || top.inElse) throw refuse("{{else}} without {{#if}}")
    top.inElse = true
  } else if (alone === "/if") {
    if (parser.open.pop() === undefined) throw refuse("{{/if}} without {{#if}}")
  } else addPlaceholder(parser, placeholder(tokens, tag))
}

function addPlaceholder(parser: Parser, node: Placeholder): void {
  current(parser).push(node)
  if (node.filter !== "image") return
  for (const { node: open } of parser.open) if (open.field === node.field) open.picture = true
}

function literal(parser: Parser, text: string): void {
  if (text.includes("}}")) throw refuse("}} without {{")
  if (text !== "") current(parser).push({ kind: "literal", text })
}

/** Whole characters, so that an emoji is not cut in half. */
const firstCharacters = (value: string, count: number): string => Array.from(value.slice(0, count * 2)).slice(0, count).join("")

export function parseTemplate(template: string, limits: { templateBytes: number; depth: number }): TemplateNode[] {
  if (utf8ByteLength(template) > limits.templateBytes) throw refuse("the template is too long")
  const parser: Parser = { root: [], open: [], maxDepth: limits.depth }
  let at = 0
  for (let start = template.indexOf("{{"); start !== -1; start = template.indexOf("{{", at)) {
    const end = template.indexOf("}}", start + 2)
    const tag = end === -1 ? "" : template.slice(start + 2, end)
    literal(parser, template.slice(at, start))
    if (end === -1 || tag.includes("{") || tag.includes("}")) throw refuse(firstCharacters(template.slice(start), 40))
    readTag(parser, tag)
    at = end + 2
  }
  literal(parser, template.slice(at))
  if (parser.open.length > 0) throw refuse("{{#if}} without {{/if}}")
  return parser.root
}
