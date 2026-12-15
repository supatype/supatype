import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { resolve } from "node:path"
import { isJsonObject } from "@supatype/shared"
import {
  Node,
  Project,
  QuoteKind,
  SyntaxKind,
  ts,
  type ObjectLiteralElementLike,
  type ObjectLiteralExpression,
  type SourceFile,
} from "ts-morph"

export interface UpdateAppConfigInput {
  mode: "none" | "static" | "proxy"
  staticDir?: string
  upstream?: string
}

export interface UpdateServerConfigInput {
  domain: string
  tlsEmail: string
  provider?: "kong" | "none"
}

/**
 * What a writer puts in one block of the config: the keys it owns, and the value text of those it
 * sets. An owned key it does not set is removed; every other key of the block is kept as written.
 */
interface BlockEntries {
  owned: readonly string[]
  set: ReadonlyArray<readonly [key: string, valueText: string]>
}

export function updateAppConfigInProject(cwd: string, input: UpdateAppConfigInput): string {
  return rewriteConfigBlock(cwd, "app", appEntries(input))
}

/**
 * Set `server.mode = "standalone"` plus `domain` and `tls` in supatype.config.ts,
 * enabling self-host HTTPS. Preserves other `server` keys (port, etc).
 */
export function updateServerConfigInProject(cwd: string, input: UpdateServerConfigInput): string {
  return rewriteConfigBlock(cwd, "server", serverEntries(input))
}

function appEntries(input: UpdateAppConfigInput): BlockEntries {
  const set: Array<readonly [string, string]> = [["mode", JSON.stringify(input.mode)]]
  if (input.mode === "proxy") set.push(["upstream", JSON.stringify(input.upstream ?? "http://localhost:3000")])
  if (input.mode === "static") set.push(["static_dir", JSON.stringify(input.staticDir ?? "./dist")])
  return { owned: ["mode", "upstream", "static_dir"], set }
}

function serverEntries(input: UpdateServerConfigInput): BlockEntries {
  const provider = input.provider ?? "kong"
  return {
    owned: ["mode", "domain", "tls"],
    set: [
      ["mode", JSON.stringify("standalone")],
      ["domain", JSON.stringify(input.domain)],
      ["tls", `{ email: ${JSON.stringify(input.tlsEmail)}, provider: ${JSON.stringify(provider)} }`],
    ],
  }
}

function rewriteConfigBlock(cwd: string, key: string, entries: BlockEntries): string {
  const configPath = resolve(cwd, "supatype.config.ts")
  if (!existsSync(configPath)) {
    throw new Error("supatype.config.ts not found. Run: supatype init")
  }
  const project = new Project({
    useInMemoryFileSystem: false,
    skipAddingFilesFromTsConfig: true,
    manipulationSettings: { quoteKind: QuoteKind.Double },
  })
  const sourceFile = project.createSourceFile(configPath, readFileSync(configPath, "utf8"), { overwrite: true })
  writeFileSync(configPath, withBlock(sourceFile, getRootConfigObject(sourceFile), key, entries), "utf8")
  return configPath
}

/**
 * The config text with `key: { ... }` in its root object, laid out one entry per line at the
 * indentation the file already uses. Spliced as text rather than through ts-morph's manipulation,
 * which against init's trailing commas wrote `mode: "proxy",,` and re-indented what it inserted to
 * nothing around it.
 */
function withBlock(sourceFile: SourceFile, root: ObjectLiteralExpression, key: string, entries: BlockEntries): string {
  const property = root.getProperty(key)
  const initializer = property !== undefined && Node.isPropertyAssignment(property) ? property.getInitializer() : undefined
  if (property !== undefined && initializer === undefined) property.remove()
  const text = sourceFile.getFullText()
  if (property !== undefined && initializer !== undefined) {
    const existing = Node.isObjectLiteralExpression(initializer) ? initializer.getProperties() : []
    const block = renderObject(mergeEntries(existing, entries), lineIndent(text, property.getStart()))
    return splice(text, initializer.getStart(), initializer.getEnd(), block)
  }
  return withAppendedProperty(text, root, key, renderObject(mergeEntries([], entries), indentationOf(text, root)))
}

function splice(text: string, start: number, end: number, replacement: string): string {
  return text.slice(0, start) + replacement + text.slice(end)
}

/** The block's lines: kept keys where they were, owned keys set in place or appended, or dropped. */
function mergeEntries(existing: readonly ObjectLiteralElementLike[], entries: BlockEntries): string[] {
  const values = new Map(entries.set)
  const written = new Set<string>()
  const lines: string[] = []
  for (const element of existing) {
    const name = elementName(element)
    if (name === undefined || !entries.owned.includes(name)) {
      // With its leading comments, which getText() leaves out.
      lines.push(element.getFullText().trim())
      continue
    }
    const value = values.get(name)
    if (value !== undefined) lines.push(`${name}: ${value}`)
    written.add(name)
  }
  for (const [name, value] of entries.set) {
    if (!written.has(name)) lines.push(`${name}: ${value}`)
  }
  return lines
}

function elementName(element: ObjectLiteralElementLike): string | undefined {
  if (Node.isPropertyAssignment(element) || Node.isShorthandPropertyAssignment(element)) return element.getName()
  return undefined
}

function renderObject(lines: readonly string[], indent: string): string {
  return `{\n${lines.map((line) => `${indent}  ${line},`).join("\n")}\n${indent}}`
}

/** The indentation of the root object's entries: that of its first entry, else two spaces. */
function indentationOf(text: string, root: ObjectLiteralExpression): string {
  const first = root.getProperties()[0]
  return first === undefined ? "  " : lineIndent(text, first.getStart())
}

/** The whitespace that starts the line `pos` is on. */
function lineIndent(text: string, pos: number): string {
  const lineStart = text.lastIndexOf("\n", pos - 1) + 1
  return /^[ \t]*/.exec(text.slice(lineStart, pos))?.[0] ?? ""
}

/**
 * `text` with `key: value,` as the root object's last entry, adding the comma the entry before may
 * lack. The separator is the parser's comma token, so a comma inside a comment beside the entry is
 * never taken for it, and the new entry goes after any comment on the separator's line, which stays
 * with the entry it was written beside.
 */
function withAppendedProperty(text: string, root: ObjectLiteralExpression, key: string, value: string): string {
  const entry = `\n${indentationOf(text, root)}${key}: ${value},`
  const last = root.getProperties().at(-1)
  if (last === undefined) return splice(text, root.getStart() + 1, root.getStart() + 1, `${entry}\n`)
  const comma = last.getNextSiblingIfKind(SyntaxKind.CommaToken)
  const separatorEnd = comma?.getEnd() ?? last.getEnd()
  const at = ts.getTrailingCommentRanges(text, separatorEnd)?.at(-1)?.end ?? separatorEnd
  const appended = splice(text, at, at, entry)
  return comma === undefined ? splice(appended, last.getEnd(), last.getEnd(), ",") : appended
}

export function getRootConfigObject(sourceFile: SourceFile): ObjectLiteralExpression {
  const exportAssignment = sourceFile.getFirstDescendantByKind(SyntaxKind.ExportAssignment)
  if (!exportAssignment) {
    throw new Error("Could not find default export in supatype.config.ts.")
  }
  const root = configObjectOf(exportAssignment.getExpression(), 0)
  if (root !== undefined) return root
  throw new Error(
    "supatype.config.ts must export an object literal, defineConfig({...}), or a const holding one.",
  )
}

/** One setting to write into the config: its path inside the root object and the value. */
export interface ConfigSettingEdit {
  path: readonly string[]
  value: unknown
  label?: string
}

function inMemoryProject(): Project {
  return new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
    manipulationSettings: { quoteKind: QuoteKind.Double },
  })
}

function inMemorySourceFile(text: string): SourceFile {
  const project = inMemoryProject()
  return project.createSourceFile("/supatype.config.ts", text)
}

/** The config text with each edit written in, keeping every other key, comment and layout intact. */
export function renderConfigSettings(text: string, edits: readonly ConfigSettingEdit[]): string {
  let out = text
  for (const edit of edits) {
    const sourceFile = inMemorySourceFile(out)
    out = setPathInObject(sourceFile, getRootConfigObject(sourceFile), edit.path, edit.value)
  }
  return out
}

/** The labels of settings that the config already declares with a different value. */
export function configSettingsConflicts(text: string, edits: readonly ConfigSettingEdit[]): string[] {
  const sourceFile = inMemorySourceFile(text)
  const root = getRootConfigObject(sourceFile)
  const conflicts: string[] = []
  for (const edit of edits) {
    if (comparePathInObject(root, edit.path, edit.value) === "differs") {
      conflicts.push(edit.label ?? edit.path.join("."))
    }
  }
  return conflicts
}

function renderConfigValue(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(renderConfigValue).join(", ")}]`
  if (isJsonObject(value)) {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
    if (entries.length === 0) return "{}"
    return `{ ${entries.map(([key, entry]) => `${key}: ${renderConfigValue(entry)}`).join(", ")} }`
  }
  return JSON.stringify(value) ?? "undefined"
}

function renderNestedObject(path: readonly string[], value: unknown, indent: string): string {
  const [head, ...rest] = path
  if (head === undefined) return renderConfigValue(value)
  if (rest.length === 0) return `{\n${indent}  ${head}: ${renderConfigValue(value)},\n${indent}}`
  const childIndent = `${indent}  `
  return `{\n${childIndent}${head}: ${renderNestedObject(rest, value, childIndent)},\n${indent}}`
}

function propertyNamed(object: ObjectLiteralExpression, key: string): ObjectLiteralElementLike | undefined {
  return object.getProperties().find((element) => elementName(element) === key)
}

function initializerOf(element: ObjectLiteralElementLike | undefined): Node | undefined {
  return element !== undefined && Node.isPropertyAssignment(element) ? element.getInitializer() : undefined
}

function setPathInObject(sourceFile: SourceFile, object: ObjectLiteralExpression, path: readonly string[], value: unknown): string {
  const text = sourceFile.getFullText()
  const [head, ...rest] = path
  if (head === undefined) return text
  const property = propertyNamed(object, head)
  if (rest.length === 0) return setLeafValue(text, object, head, property, renderConfigValue(value))
  const initializer = initializerOf(property)
  if (Node.isObjectLiteralExpression(initializer)) return setPathInObject(sourceFile, initializer, rest, value)
  const indent = property === undefined ? objectEntryIndent(text, object) : lineIndent(text, property.getStart())
  const nested = renderNestedObject(rest, value, indent)
  if (property !== undefined) return replacePropertyValue(text, property, head, nested)
  return insertProperty(text, object, head, nested)
}

function setLeafValue(
  text: string,
  object: ObjectLiteralExpression,
  key: string,
  property: ObjectLiteralElementLike | undefined,
  valueText: string,
): string {
  if (property === undefined) return insertProperty(text, object, key, valueText)
  if (Node.isPropertyAssignment(property)) {
    const initializer = property.getInitializer()
    if (initializer !== undefined) return splice(text, initializer.getStart(), initializer.getEnd(), valueText)
  }
  return splice(text, property.getStart(), property.getEnd(), `${key}: ${valueText}`)
}

function replacePropertyValue(text: string, property: ObjectLiteralElementLike, key: string, valueText: string): string {
  if (Node.isPropertyAssignment(property)) {
    const initializer = property.getInitializer()
    if (initializer !== undefined) return splice(text, initializer.getStart(), initializer.getEnd(), valueText)
  }
  return splice(text, property.getStart(), property.getEnd(), `${key}: ${valueText}`)
}

function objectEntryIndent(text: string, object: ObjectLiteralExpression): string {
  const first = object.getProperties()[0]
  if (first !== undefined) return lineIndent(text, first.getStart())
  const parent = object.getParent()
  if (parent !== undefined && (Node.isPropertyAssignment(parent) || Node.isShorthandPropertyAssignment(parent))) {
    return `${lineIndent(text, parent.getStart())}  `
  }
  return "  "
}

function insertSingleLineProperty(text: string, object: ObjectLiteralExpression, key: string, valueText: string): string {
  const properties = object.getProperties()
  if (properties.length === 0) {
    const inner = text.slice(object.getStart() + 1, object.getEnd() - 1)
    if (inner.trim() === "") {
      return splice(text, object.getStart() + 1, object.getEnd() - 1, ` ${key}: ${valueText} `)
    }
  }
  const last = properties.at(-1)
  if (last === undefined) return splice(text, object.getEnd() - 1, object.getEnd() - 1, ` ${key}: ${valueText} `)
  const comma = last.getNextSiblingIfKind(SyntaxKind.CommaToken)
  if (comma !== undefined) return splice(text, comma.getEnd(), comma.getEnd(), ` ${key}: ${valueText},`)
  return splice(text, last.getEnd(), last.getEnd(), `, ${key}: ${valueText}`)
}

function insertMultilineProperty(
  text: string,
  object: ObjectLiteralExpression,
  key: string,
  valueText: string,
): string {
  const last = object.getProperties().at(-1)
  if (last === undefined) {
    const indent = objectEntryIndent(text, object)
    return splice(text, object.getStart() + 1, object.getStart() + 1, `\n${indent}${key}: ${valueText},`)
  }
  const indent = lineIndent(text, last.getStart())
  const comma = last.getNextSiblingIfKind(SyntaxKind.CommaToken)
  const separatorEnd = comma?.getEnd() ?? last.getEnd()
  const at = ts.getTrailingCommentRanges(text, separatorEnd)?.at(-1)?.end ?? separatorEnd
  const withEntry = splice(text, at, at, `\n${indent}${key}: ${valueText},`)
  return comma === undefined ? splice(withEntry, last.getEnd(), last.getEnd(), ",") : withEntry
}

function insertProperty(text: string, object: ObjectLiteralExpression, key: string, valueText: string): string {
  const singleLine = !text.slice(object.getStart(), object.getEnd()).includes("\n")
  return singleLine
    ? insertSingleLineProperty(text, object, key, valueText)
    : insertMultilineProperty(text, object, key, valueText)
}

type LiteralResult = { ok: true; value: unknown } | { ok: false }

function literalOfProperty(element: ObjectLiteralElementLike): LiteralResult {
  if (Node.isShorthandPropertyAssignment(element) || !Node.isPropertyAssignment(element)) return { ok: false }
  const initializer = element.getInitializer()
  return initializer === undefined ? { ok: false } : literalOf(initializer)
}

function literalOfArray(node: Node): LiteralResult {
  if (!Node.isArrayLiteralExpression(node)) return { ok: false }
  const values: unknown[] = []
  for (const element of node.getElements()) {
    const result = literalOf(element)
    if (!result.ok) return { ok: false }
    values.push(result.value)
  }
  return { ok: true, value: values }
}

function literalOfObject(node: Node): LiteralResult {
  if (!Node.isObjectLiteralExpression(node)) return { ok: false }
  const entries: Record<string, unknown> = {}
  for (const property of node.getProperties()) {
    const name = elementName(property)
    if (name === undefined) return { ok: false }
    const result = literalOfProperty(property)
    if (!result.ok) return { ok: false }
    entries[name] = result.value
  }
  return { ok: true, value: entries }
}

function literalOf(node: Node): LiteralResult {
  if (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node) || Node.isNumericLiteral(node)) {
    return { ok: true, value: node.getLiteralValue() }
  }
  const kind = node.getKind()
  if (kind === SyntaxKind.TrueKeyword || kind === SyntaxKind.FalseKeyword) return { ok: true, value: kind === SyntaxKind.TrueKeyword }
  if (kind === SyntaxKind.NullKeyword) return { ok: true, value: null }
  if (Node.isArrayLiteralExpression(node)) return literalOfArray(node)
  if (Node.isObjectLiteralExpression(node)) return literalOfObject(node)
  if (Node.isPrefixUnaryExpression(node) && node.getOperatorToken() === SyntaxKind.MinusToken) {
    const operand = literalOf(node.getOperand())
    return operand.ok && typeof operand.value === "number"
      ? { ok: true, value: -operand.value }
      : { ok: false }
  }
  if (Node.isParenthesizedExpression(node) || Node.isAsExpression(node) || Node.isSatisfiesExpression(node)) {
    return literalOf(node.getExpression())
  }
  return { ok: false }
}

function configValuesEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((entry, index) => configValuesEqual(entry, right[index]))
  }
  if (isJsonObject(left) && isJsonObject(right)) {
    const keys = Object.keys(left)
    return keys.length === Object.keys(right).length && keys.every((key) => configValuesEqual(left[key], right[key]))
  }
  return false
}

function comparePathInObject(
  object: ObjectLiteralExpression,
  path: readonly string[],
  value: unknown,
): "missing" | "same" | "differs" {
  const [head, ...rest] = path
  if (head === undefined) return "differs"
  const property = propertyNamed(object, head)
  if (property === undefined) return "missing"
  if (rest.length > 0) {
    const initializer = initializerOf(property)
    if (!Node.isObjectLiteralExpression(initializer)) return "differs"
    return comparePathInObject(initializer, rest, value)
  }
  const literal = literalOfProperty(property)
  if (!literal.ok) return "differs"
  return configValuesEqual(literal.value, value) ? "same" : "differs"
}

/**
 * The object literal `expr` stands for: itself, through parentheses, `as` or `satisfies`, the first
 * argument of `defineConfig(...)`, or the initializer of a top-level const it names.
 *
 * `const local = { versions: {...} }` then `export default local` read as no config at all, so
 * `update` took a local override's pin for none and wrote over the main file's (0.9.2 round 5).
 */
function configObjectOf(expr: Node, depth: number): ObjectLiteralExpression | undefined {
  // A const naming itself through another is the deepest real config; this only stops a cycle.
  if (depth > 8) return undefined
  if (Node.isObjectLiteralExpression(expr)) return expr
  if (Node.isParenthesizedExpression(expr) || Node.isAsExpression(expr) || Node.isSatisfiesExpression(expr)) {
    return configObjectOf(expr.getExpression(), depth + 1)
  }
  if (Node.isCallExpression(expr)) {
    const [first] = expr.getArguments()
    return first === undefined ? undefined : configObjectOf(first, depth + 1)
  }
  if (Node.isIdentifier(expr)) {
    const initializer = expr.getSourceFile().getVariableDeclaration(expr.getText())?.getInitializer()
    return initializer === undefined ? undefined : configObjectOf(initializer, depth + 1)
  }
  return undefined
}
