import type { ElementNode, LexicalNode } from "lexical"
import {
  BOLD_ITALIC_STAR,
  BOLD_STAR,
  CODE,
  HEADING,
  INLINE_CODE,
  ITALIC_STAR,
  ORDERED_LIST,
  QUOTE,
  STRIKETHROUGH,
  UNORDERED_LIST,
  type ElementTransformer,
  type Transformer,
} from "@lexical/markdown"
import { $createHorizontalRuleNode, $isHorizontalRuleNode, HorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode"

/** `---`, `***` or `___` on a line of its own becomes a divider. */
export const DIVIDER: ElementTransformer = {
  dependencies: [HorizontalRuleNode],
  export: (node: LexicalNode) => ($isHorizontalRuleNode(node) ? "---" : null),
  regExp: /^(---|\*\*\*|___)\s?$/,
  replace: (parent: ElementNode, _children, _match, isImport) => {
    const rule = $createHorizontalRuleNode()
    if (isImport || parent.getNextSibling() !== null) parent.replace(rule)
    else parent.insertBefore(rule)
    rule.selectNext()
  },
  type: "element",
}

/**
 * The markdown a writer can type to format as they go: `# ` to `###### ` for headings, `> ` for a
 * quote, `- ` or `* ` and `1. ` for lists, three backticks and an optional language then a space
 * for a code block, `---` for a divider, and `**bold**`, `*italic*`, `~~struck~~` and `` `code` ``
 * inline.
 */
export const MARKDOWN_SHORTCUTS: readonly Transformer[] = [
  HEADING, QUOTE, UNORDERED_LIST, ORDERED_LIST, CODE, DIVIDER,
  BOLD_ITALIC_STAR, BOLD_STAR, ITALIC_STAR, STRIKETHROUGH, INLINE_CODE,
]
