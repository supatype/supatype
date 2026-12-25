/**
 * Whether a saved rich text value shows anything. Text counts when it is more than whitespace, and
 * an image, an embed, a divider or a block counts on its own. The editor's `richTextIsEmpty` and the
 * renderers' locale fallback both ask this, so "empty" means one thing everywhere.
 */

/** Nodes that show something without any text of their own: a picture, a frame, a rule, a block. */
const CONTENT_WITHOUT_TEXT: ReadonlySet<string> = new Set(["image", "embed", "horizontalrule", "supatype-block"])

function nodeHasContent(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(nodeHasContent)
  if (typeof node !== "object" || node === null) return false
  if ("type" in node && typeof node.type === "string" && CONTENT_WITHOUT_TEXT.has(node.type)) return true
  if ("text" in node && typeof node.text === "string" && node.text.trim() !== "") return true
  if ("root" in node && nodeHasContent(node.root)) return true
  return "children" in node && nodeHasContent(node.children)
}

/**
 * True when `value` shows something: an editor state, a root node, a list of nodes, or plain text
 * that is more than whitespace. Null, undefined and a document of empty paragraphs are false.
 */
export function richTextHasContent(value: unknown): boolean {
  return typeof value === "string" ? value.trim() !== "" : nodeHasContent(value)
}
