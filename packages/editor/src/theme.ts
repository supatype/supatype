import type { EditorThemeClasses } from "lexical"

/**
 * The class names Lexical puts on what the editor renders, when the caller passes no theme of its
 * own. Each has a rule in `@supatype/editor/styles.css`, themed by the `--su-rt-*` custom
 * properties. Studio and AutoForm pass utility-class themes instead.
 */
export const EDITOR_THEME = {
  heading: { h1: "su-rt-h1", h2: "su-rt-h2", h3: "su-rt-h3" },
  text: {
    bold: "su-rt-bold",
    italic: "su-rt-italic",
    underline: "su-rt-underline",
    strikethrough: "su-rt-strikethrough",
    underlineStrikethrough: "su-rt-underline-strikethrough",
  },
  list: { ul: "su-rt-ul", ol: "su-rt-ol", listitem: "su-rt-li" },
  link: "su-rt-link",
  paragraph: "su-rt-p",
  quote: "su-rt-quote",
  hr: "su-rt-hr",
  hrSelected: "su-rt-hr-selected",
  code: "su-rt-code",
  table: "su-rt-table",
  tableCell: "su-rt-td",
  tableCellHeader: "su-rt-th",
  tableSelection: "su-rt-table-selection",
  tableCellSelected: "su-rt-cell-selected",
  imageBlock: "su-rt-image-block",
  image: "su-rt-image",
  imageSelected: "su-rt-image-selected",
  embed: "su-rt-embed",
  embedSelected: "su-rt-embed-selected",
  embedCaption: "su-rt-embed-caption",
  block: "su-rt-block",
  blockSelected: "su-rt-block-selected",
  blockTitle: "su-rt-block-title",
} satisfies EditorThemeClasses

export type { EditorThemeClasses }
