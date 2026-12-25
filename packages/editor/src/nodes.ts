import type { Klass, LexicalNode } from "lexical"
import { HeadingNode, QuoteNode } from "@lexical/rich-text"
import { ListItemNode, ListNode } from "@lexical/list"
import { AutoLinkNode, LinkNode } from "@lexical/link"
import { HorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode"
import { CodeHighlightNode, CodeNode } from "@lexical/code-core"
import { TableCellNode, TableNode, TableRowNode } from "@lexical/table"
import { ImageNode } from "./nodes/ImageNode.js"
import { EmbedNode } from "./nodes/EmbedNode.js"
import { SupatypeBlockNode } from "./nodes/SupatypeBlockNode.js"

/**
 * Every node class the editor registers: everything a saved document can hold beyond Lexical's own
 * root, paragraph, text, tab and line break. A document holding a node type missing here cannot be
 * loaded, so this list only grows.
 */
export const EDITOR_NODES: readonly Klass<LexicalNode>[] = [
  HeadingNode, QuoteNode, ListNode, ListItemNode, LinkNode, AutoLinkNode, HorizontalRuleNode, CodeNode,
  CodeHighlightNode, TableNode, TableRowNode, TableCellNode, ImageNode, EmbedNode, SupatypeBlockNode,
]

/** Lexical's own node types, which every editor has. */
const CORE_NODE_TYPES = ["root", "paragraph", "text", "linebreak", "tab"]

/** Every node `type` a document the editor loads may hold. */
export const EDITOR_NODE_TYPES: ReadonlySet<string> = new Set([...CORE_NODE_TYPES, ...EDITOR_NODES.map((node) => node.getType())])
