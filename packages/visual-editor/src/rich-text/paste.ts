import { $generateNodesFromDOM } from "@lexical/html"
import {
  $getSelection,
  $insertNodes,
  COMMAND_PRIORITY_HIGH,
  PASTE_COMMAND,
  type LexicalEditor,
} from "lexical"
import { safeHref } from "@supatype/common/richtext"

const ALLOWED: ReadonlySet<string> = new Set(["P", "H1", "H2", "H3", "UL", "OL", "LI", "BLOCKQUOTE", "STRONG", "B", "EM", "I", "U", "S", "CODE", "BR", "A"])

/** Elements dropped with everything inside them, since their content is not text a person pasted. */
const DROPPED: ReadonlySet<string> = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "EMBED", "TEMPLATE", "NOSCRIPT", "SVG", "MATH", "META", "LINK", "TITLE", "HEAD", "TEXTAREA", "SELECT", "FRAME", "FRAMESET", "NOFRAMES"])

/** Elements that become a paragraph, so pasted text keeps its breaks. */
const PARAGRAPHS: ReadonlySet<string> = new Set(["DIV", "SECTION", "ARTICLE", "H4", "H5", "H6", "PRE", "TR"])

/** The tag a pasted element is kept as, or null when only what is inside it is kept: an unlisted element, or a link with no safe address. */
function keptTag(source: Element): { tag: string; href?: string } | null {
  if (PARAGRAPHS.has(source.tagName)) return { tag: "P" }
  if (!ALLOWED.has(source.tagName)) return null
  if (source.tagName !== "A") return { tag: source.tagName }
  const href = safeHref(source.getAttribute("href") ?? undefined)
  return href === undefined ? null : { tag: "A", href }
}

function cleanNode(node: Node, out: Document): Node {
  if (node.nodeType === Node.TEXT_NODE) return out.createTextNode(node.textContent ?? "")
  if (!(node instanceof Element) || DROPPED.has(node.tagName.toUpperCase())) return out.createDocumentFragment()
  const kept = keptTag(node)
  const copy = kept === null ? out.createDocumentFragment() : out.createElement(kept.tag)
  if (kept?.href !== undefined && copy instanceof Element) copy.setAttribute("href", kept.href)
  for (const child of node.childNodes) copy.append(cleanNode(child, out))
  return copy
}

/**
 * The pasted HTML reduced to the allowlist, in a document that never runs scripts or loads anything.
 * Anything else is unwrapped to its text; a link keeps only an `href` that is safe.
 */
export function sanitizePastedHtml(html: string): Document {
  const source = new DOMParser().parseFromString(html, "text/html")
  const clean = new DOMParser().parseFromString("<!doctype html><body></body>", "text/html")
  for (const child of source.body.childNodes) clean.body.append(cleanNode(child, clean))
  return clean
}

/** The HTML on the clipboard of a paste event, or "" when there is none. */
function clipboardHtml(event: Event): string {
  const data = "clipboardData" in event ? event.clipboardData : null
  if (typeof data !== "object" || data === null || !("getData" in data) || typeof data.getData !== "function") return ""
  const html: unknown = Reflect.apply(data.getData, data, ["text/html"])
  return typeof html === "string" ? html : ""
}

function handlePaste(editor: LexicalEditor, event: Event): boolean {
  const html = clipboardHtml(event)
  if (html === "") return false
  event.preventDefault()
  editor.update(() => {
    if ($getSelection() === null) return
    $insertNodes($generateNodesFromDOM(editor, sanitizePastedHtml(html)))
  })
  return true
}

/** Make pasted HTML go through the allowlist before the editor reads it. Plain text keeps the editor's own paste. */
export function registerSafePaste(editor: LexicalEditor): () => void {
  return editor.registerCommand(PASTE_COMMAND, (event) => handlePaste(editor, event), COMMAND_PRIORITY_HIGH)
}
