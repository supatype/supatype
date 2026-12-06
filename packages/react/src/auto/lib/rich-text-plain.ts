import { isJsonObject } from "@supatype/common/record-checks"

/**
 * What the rich text input does without an editor: a saved document read as plain lines, and lines
 * written back as a document of plain paragraphs. A document that holds more than plain paragraphs
 * (a heading, a list, bold text, a link) is shown but not edited, since writing it back as plain
 * paragraphs would throw the formatting away.
 */

type Json = Record<string, unknown>

function childrenOf(node: unknown): unknown[] {
  return isJsonObject(node) && Array.isArray(node["children"]) ? node["children"] : []
}

function rootOf(doc: unknown): Json | null {
  return isJsonObject(doc) && isJsonObject(doc["root"]) ? doc["root"] : null
}

/** One paragraph's text: its text nodes joined, a line break node as a newline. */
function paragraphText(paragraph: unknown): string {
  return childrenOf(paragraph)
    .map((node) => (isJsonObject(node) && typeof node["text"] === "string" ? node["text"] : ""))
    .join("")
}

/** The document's paragraphs as lines of text. A value that is not a document has none. */
export function plainTextOf(doc: unknown): string {
  const root = rootOf(doc)
  return root === null ? "" : childrenOf(root).map(paragraphText).join("\n")
}

/** Every text node of a document, or of one node of it, joined with nothing between them. A value that is no document has none. */
export function lexicalText(node: unknown): string {
  if (!isJsonObject(node)) return ""
  if (typeof node["text"] === "string") return node["text"]
  if (isJsonObject(node["root"])) return lexicalText(node["root"])
  return childrenOf(node).map(lexicalText).join("")
}

function isPlainText(node: unknown): boolean {
  return isJsonObject(node) && node["type"] === "text" && node["format"] === 0
}

function isPlainParagraph(node: unknown): boolean {
  return isJsonObject(node) && node["type"] === "paragraph" && childrenOf(node).every(isPlainText)
}

/** True when the value is nothing, or a document of plain paragraphs only. */
export function isPlainDocument(doc: unknown): boolean {
  if (doc === null || doc === undefined) return true
  const root = rootOf(doc)
  return root !== null && childrenOf(root).every(isPlainParagraph)
}

function paragraphOf(line: string): Json {
  const text = { type: "text", version: 1, text: line, detail: 0, format: 0, mode: "normal", style: "" }
  return { type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: line === "" ? [] : [text] }
}

/** Lines of text as a saved document, or null for no text at all: empty is no value. */
export function documentOfText(text: string): Json | null {
  if (text.trim() === "") return null
  const children = text.split("\n").map(paragraphOf)
  return { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children } }
}
