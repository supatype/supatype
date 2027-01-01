/** The blocks, read from `blocks.json`. The server embeds a byte for byte copy of that file. */
import { isArrayOf, isNumber, isOneOf, isRecordOf, isShape, isString, optional, type FromShape } from "../json.js"
import { EmailRenderError } from "./errors.js"
import file from "./blocks.json" with { type: "json" }
import { parseTemplate, type TemplateNode } from "./template.js"

const isWidget = isOneOf(["text", "textarea", "number", "select", "color", "url", "image"])
const isField = isShape({
  name: isString,
  label: isString,
  widget: isWidget,
  required: isOneOf([true, false]),
  localized: isOneOf([true, false]),
  options: optional(isRecordOf(isArrayOf(isString))),
})
const entryShape = {
  name: isString,
  label: isString,
  description: isString,
  icon: isString,
  fields: isArrayOf(isField),
  template: isString,
  text: isString,
}
export const isEmailBlock = isShape(entryShape)
const isPair = isShape({ before: isString, after: isString })
const isFile = isShape({
  limits: isShape({ templateBytes: isNumber, depth: isNumber, blocks: isNumber, outputBytes: isNumber, subjectBytes: isNumber }),
  fonts: isRecordOf(isString),
  frame: isPair,
  row: isPair,
  blocks: isArrayOf(isEmailBlock),
})

/** One block: its name and fields, as Studio reads them, and its templates for HTML and plain text. */
export type EmailBlockDefinition = FromShape<typeof entryShape>
export type EmailLimits = FromShape<{ templateBytes: typeof isNumber; depth: typeof isNumber; blocks: typeof isNumber; outputBytes: typeof isNumber; subjectBytes: typeof isNumber }>

export interface CompiledBlock {
  label: string
  html: TemplateNode[]
  text: TemplateNode[]
}

function readFile(value: unknown) {
  if (!isFile(value)) throw new EmailRenderError("bad_template", "blocks.json")
  return value
}

const data = readFile(file)

export const EMAIL_LIMITS: EmailLimits = data.limits
export const EMAIL_FONTS: Readonly<Record<string, string>> = data.fonts
export const EMAIL_BLOCKS: readonly EmailBlockDefinition[] = data.blocks

const compile = (template: string): TemplateNode[] => parseTemplate(template, EMAIL_LIMITS)

export const FRAME = { before: compile(data.frame.before), after: compile(data.frame.after) }
export const ROW = { before: compile(data.row.before), after: compile(data.row.after) }

export function compileBlocks(blocks: readonly EmailBlockDefinition[]): ReadonlyMap<string, CompiledBlock> {
  return new Map(blocks.map((block) => [block.name, { label: block.label, html: compile(block.template), text: compile(block.text) }]))
}

export const COMPILED_BLOCKS = compileBlocks(EMAIL_BLOCKS)
