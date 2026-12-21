// @supatype/editor/document: what a saved RichText document is, without the editor. Nothing here
// imports Lexical, so a server, a renderer or @supatype/ui's main entry can use it with no Lexical
// installed.

import type { SerializedEditorState, SerializedLexicalNode } from "@supatype/types/lexical"

export type { SerializedEditorState, SerializedLexicalNode }

/** Lexical-compatible empty document (one empty paragraph). */
export function emptyRichTextDocument(): SerializedEditorState {
  return stringToRichTextDocument("")
}

/** Plain sentence → minimal Lexical document (single paragraph). Not HTML, literal text only. */
export function stringToRichTextDocument(text: string): SerializedEditorState {
  return {
    root: {
      type: "root",
      format: "",
      indent: 0,
      version: 1,
      children: [
        {
          type: "paragraph",
          format: "",
          indent: 0,
          version: 1,
          children: [
            {
              type: "text",
              text,
              format: 0,
              style: "",
              mode: "normal",
              detail: 0,
              version: 1,
            },
          ],
        },
      ],
    },
  }
}

function isLexicalDocument(value: unknown): value is SerializedEditorState {
  return (
    typeof value === "object" &&
    value !== null &&
    "root" in value &&
    typeof value.root === "object"
  )
}

/**
 * Normalize a RichText default or seed value: Lexical object passthrough, JSON Lexical string, or plain string → Lexical.
 * Does not parse HTML.
 */
export function normalizeRichTextDefault(
  value: SerializedEditorState | string | null | undefined,
): SerializedEditorState | null {
  if (value === null || value === undefined) return null
  if (isLexicalDocument(value)) return value
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        if (isLexicalDocument(parsed)) return parsed
      } catch {
        // fall through: treat as plain text
      }
    }
    return stringToRichTextDocument(value)
  }
  return null
}

function collectText(node: SerializedLexicalNode): string {
  let out = ""
  if (typeof node.text === "string") out += node.text
  const children = node.children
  if (Array.isArray(children)) {
    for (const c of children) out += collectText(c as SerializedLexicalNode)
  }
  return out
}

/** Blocks that show something without any text of their own: a picture, a frame, a rule. */
const CONTENT_WITHOUT_TEXT: ReadonlySet<string> = new Set(["image", "embed", "horizontalrule"])

/**
 * True when the document shows nothing: no visible text (whitespace-only counts as empty) and no
 * image, embed or divider. A required rich text field holding only an image is filled in.
 */
export function richTextIsEmpty(state: SerializedEditorState | null | undefined): boolean {
  if (state === null || state === undefined) return true
  if (collectText(state.root).trim() !== "") return false
  return ![...nodeTypesOf(state)].some((type) => CONTENT_WITHOUT_TEXT.has(type))
}

function collectTypes(node: unknown, into: Set<string>): void {
  if (typeof node !== "object" || node === null) return
  if ("type" in node && typeof node.type === "string") into.add(node.type)
  const children: unknown = "children" in node ? node.children : undefined
  if (Array.isArray(children)) for (const child of children) collectTypes(child, into)
}

/** Every node `type` a saved document holds, the root's included. */
export function nodeTypesOf(state: SerializedEditorState): Set<string> {
  const types = new Set<string>()
  collectTypes(state.root, types)
  return types
}
