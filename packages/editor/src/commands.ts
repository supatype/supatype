import { $createParagraphNode, $isElementNode, $isParagraphNode, type LexicalEditor } from "lexical"
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text"
import { INSERT_ORDERED_LIST_COMMAND, INSERT_UNORDERED_LIST_COMMAND } from "@lexical/list"
import { INSERT_HORIZONTAL_RULE_COMMAND } from "@lexical/react/LexicalHorizontalRuleNode"
import { $createCodeNode } from "@lexical/code-core"
import { $isTableNode, INSERT_TABLE_COMMAND } from "@lexical/table"
import { $blockAtCaret, $insertBlockNode, setSelectedBlocks } from "./blocks.js"
import { EMBED_PROVIDERS } from "@supatype/types/lexical"
import { OPEN_BLOCK_POPOVER_COMMAND, OPEN_EMBED_DIALOG_COMMAND, OPEN_IMAGE_DIALOG_COMMAND } from "./dialog-commands.js"
import { glyphOfIcon } from "./block-preview.js"
import type { EditorBlockType } from "./block-types.js"
import { $createSupatypeBlockNode } from "./nodes/SupatypeBlockNode.js"

/**
 * Something the slash menu and a block's "turn into" list can do: insert a block or turn the
 * current one into another kind. `keywords` are matched as well as the label when the menu filters.
 */
export interface EditorCommand {
  key: string
  label: string
  /** A short glyph shown beside the label. */
  glyph: string
  /** A block kind's icon name, drawn by the `BlockIcon` part in place of `glyph`. */
  icon?: string
  keywords: readonly string[]
  /** A heading the slash menu lists the command under, such as "Blocks". Commands with none come first. */
  group?: string
  run: (editor: LexicalEditor) => void
}

const heading = (level: 1 | 2 | 3): EditorCommand => ({
  key: `h${level}`,
  label: `Heading ${level}`,
  glyph: `H${level}`,
  keywords: ["heading", "title", `h${level}`],
  run: (editor) => { setSelectedBlocks(editor, () => $createHeadingNode(`h${level}`)) },
})

export const PARAGRAPH_COMMAND: EditorCommand = {
  key: "paragraph",
  label: "Paragraph",
  glyph: "¶",
  keywords: ["text", "paragraph", "plain"],
  run: (editor) => { setSelectedBlocks(editor, () => $createParagraphNode()) },
}

export const BULLET_LIST_COMMAND: EditorCommand = {
  key: "bullet-list",
  label: "Bullet list",
  glyph: "•",
  keywords: ["list", "bullet", "unordered", "ul"],
  run: (editor) => { editor.dispatchCommand(INSERT_UNORDERED_LIST_COMMAND, undefined) },
}

export const NUMBERED_LIST_COMMAND: EditorCommand = {
  key: "numbered-list",
  label: "Numbered list",
  glyph: "1.",
  keywords: ["list", "numbered", "ordered", "ol"],
  run: (editor) => { editor.dispatchCommand(INSERT_ORDERED_LIST_COMMAND, undefined) },
}

export const QUOTE_COMMAND: EditorCommand = {
  key: "quote",
  label: "Quote",
  glyph: "❝",
  keywords: ["quote", "blockquote", "citation"],
  run: (editor) => { setSelectedBlocks(editor, () => $createQuoteNode()) },
}

export const CODE_BLOCK_COMMAND: EditorCommand = {
  key: "code",
  label: "Code block",
  glyph: "</>",
  keywords: ["code", "snippet", "pre", "source"],
  run: (editor) => { setSelectedBlocks(editor, () => $createCodeNode()) },
}

export const TABLE_COMMAND: EditorCommand = {
  key: "table",
  label: "Table",
  glyph: "▦",
  keywords: ["table", "grid", "rows", "columns"],
  run: (editor) => {
    editor.update(() => {
      const line = $blockAtCaret()
      editor.dispatchCommand(INSERT_TABLE_COMMAND, { rows: "3", columns: "3", includeHeaders: { rows: true, columns: false } })
      const table = [line?.getNextSibling(), $blockAtCaret()?.getPreviousSibling()].find($isTableNode)
      if (table === undefined) return
      // The table takes the place of an empty line it was typed on, and the caret goes into its first
      // cell rather than the line Lexical leaves after it.
      if ($isParagraphNode(line) && line.isEmpty() && line.getNextSibling() === table) line.remove()
      const firstCell = table.getFirstDescendant()
      if ($isElementNode(firstCell)) firstCell.selectStart()
    })
  },
}

export const IMAGE_COMMAND: EditorCommand = {
  key: "image",
  label: "Image",
  glyph: "▣",
  keywords: ["image", "picture", "photo", "img"],
  run: (editor) => { editor.dispatchCommand(OPEN_IMAGE_DIALOG_COMMAND, undefined) },
}

export const EMBED_COMMAND: EditorCommand = {
  key: "embed",
  label: "Embed",
  glyph: "▶",
  keywords: ["embed", "video", "sandbox", ...EMBED_PROVIDERS],
  run: (editor) => { editor.dispatchCommand(OPEN_EMBED_DIALOG_COMMAND, undefined) },
}

export const DIVIDER_COMMAND: EditorCommand = {
  key: "divider",
  label: "Divider",
  glyph: "─",
  keywords: ["divider", "rule", "line", "separator", "hr"],
  run: (editor) => { editor.dispatchCommand(INSERT_HORIZONTAL_RULE_COMMAND, undefined) },
}

export const HEADING_COMMANDS: readonly EditorCommand[] = [heading(1), heading(2), heading(3)]

/** The commands that change the kind of the current block, in the order menus list them. */
export const BLOCK_KIND_COMMANDS: readonly EditorCommand[] = [
  PARAGRAPH_COMMAND, ...HEADING_COMMANDS, BULLET_LIST_COMMAND, NUMBERED_LIST_COMMAND, QUOTE_COMMAND, CODE_BLOCK_COMMAND,
]

/** True when `command`'s label or a keyword starts a word that begins with `query`, case ignored. */
export function matchesQuery(command: EditorCommand, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === "") return true
  const words = [command.label, ...command.keywords].flatMap((text) => text.toLowerCase().split(/\s+/))
  return words.some((word) => word.startsWith(q)) || command.label.toLowerCase().includes(q)
}

/** Which of the blocks that need somewhere to come from the editor can offer. */
export interface InsertOptions {
  /** The editor was given somewhere to get images. */
  images: boolean
  /** At least one embed provider is allowed. */
  embeds: boolean
  /** The block kinds the editor was given, one slash entry each. */
  blockTypes?: readonly EditorBlockType[]
}

/**
 * The blocks the toolbar's insert group offers, in order. Image only when the editor was given
 * somewhere to get images, and Embed only when at least one provider is allowed.
 */
export function insertCommands({ images, embeds }: InsertOptions): EditorCommand[] {
  return [
    QUOTE_COMMAND, CODE_BLOCK_COMMAND, TABLE_COMMAND,
    ...(images ? [IMAGE_COMMAND] : []), ...(embeds ? [EMBED_COMMAND] : []), DIVIDER_COMMAND,
  ]
}

/** The group the slash menu lists block kinds under. */
export const BLOCKS_GROUP = "Blocks"

/**
 * The slash entry that inserts a block of kind `type` with no data, and asks for its fields popover
 * to open (a host that gave no fields form has none, so nothing opens).
 */
export function blockCommand(type: EditorBlockType): EditorCommand {
  const icon = type.icon !== undefined && type.icon !== "" ? type.icon : undefined
  return {
    key: `block-${type.name}`,
    label: type.label,
    glyph: glyphOfIcon(type.icon),
    ...(icon !== undefined && { icon }),
    keywords: ["block", type.name],
    group: BLOCKS_GROUP,
    run: (editor) => {
      editor.update(() => {
        const node = $createSupatypeBlockNode({ type: type.name, data: {} })
        $insertBlockNode(node)
        editor.dispatchCommand(OPEN_BLOCK_POPOVER_COMMAND, node.getKey())
      })
    },
  }
}

/**
 * What the slash menu lists, in order: the headings and lists, the toolbar's insert group, then one
 * entry per block kind under "Blocks".
 */
export function slashCommands(options: InsertOptions): EditorCommand[] {
  return [
    ...HEADING_COMMANDS, BULLET_LIST_COMMAND, NUMBERED_LIST_COMMAND, ...insertCommands(options),
    ...(options.blockTypes ?? []).map(blockCommand),
  ]
}
