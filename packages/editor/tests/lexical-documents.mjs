// Documents built with the real Lexical runtime and the editor's own node set and list transforms,
// so the renderer fixtures in packages/common/tests/fixtures are what the editor writes rather
// than what someone remembered it writing.
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTabNode,
  $createTextNode,
  $getRoot,
  createEditor,
} from "lexical"
import { $createHeadingNode, $createQuoteNode } from "@lexical/rich-text"
import { $createListItemNode, $createListNode, registerList } from "@lexical/list"
import { $createAutoLinkNode, $createLinkNode } from "@lexical/link"
import { $createHorizontalRuleNode, HorizontalRuleNode } from "@lexical/react/LexicalHorizontalRuleNode"
import { $createCodeNode } from "@lexical/code-core"
import { $createTableCellNode, $createTableNode, $createTableRowNode, TableCellHeaderStates } from "@lexical/table"
import { $createEmbedNode, $createImageNode } from "../dist/index.js"

function text(value, ...formats) {
  const node = $createTextNode(value)
  for (const format of formats) node.toggleFormat(format)
  return node
}

function paragraph(...children) {
  return $createParagraphNode().append(...children)
}

function list(type, items, start = 1) {
  const node = $createListNode(type, start)
  items.forEach((children, index) => {
    const checked = type === "check" ? index % 2 === 0 : undefined
    node.append($createListItemNode(checked).append(...children))
  })
  return node
}

/** An image stored in the `images` bucket at `path`, as the editor saves one. */
function image(path, altText) {
  const src = `https://project.example.com/storage/v1/object/public/images/${path}`
  return $createImageNode({ src, altText, bucket: "images", path, width: 1200, height: 800 })
}

/** A table of `rows`, each a list of cell texts; the first row is a header row. */
function table(rows) {
  const node = $createTableNode()
  rows.forEach((cells, index) => {
    const header = index === 0 ? TableCellHeaderStates.ROW : TableCellHeaderStates.NO_STATUS
    node.append($createTableRowNode().append(...cells.map((cell) => $createTableCellNode(header).append(paragraph(text(cell))))))
  })
  return node
}

function link(url, label, attributes = {}) {
  return paragraph($createLinkNode(url, attributes).append(text(label)))
}

const SINGLE_FORMATS = [
  "bold", "italic", "strikethrough", "underline", "code", "subscript", "superscript", "highlight",
  "lowercase", "uppercase", "capitalize",
]

/** Each fixture, built inside an editor update. */
export const BUILDERS = {
  formats: () => {
    $getRoot().append(paragraph(...SINGLE_FORMATS.map((f) => text(f, f))))
  },
  formatCombinations: () => {
    $getRoot().append(
      paragraph(
        text("bold italic", "bold", "italic"),
        text("bold code", "bold", "code"),
        text("underline strikethrough", "underline", "strikethrough"),
        text("everything", "bold", "italic", "strikethrough", "underline", "code", "highlight"),
        text("sub and sup", "subscript", "superscript"),
      ),
    )
  },
  headings: () => {
    $getRoot().append(...["h1", "h2", "h3", "h4", "h5", "h6"].map((tag) => $createHeadingNode(tag).append(text(`Heading ${tag}`))))
  },
  blockAttributes: () => {
    $getRoot().append(...["left", "center", "right", "justify", "start", "end"].map((f) => $createParagraphNode().setFormat(f).append(text(f))))
    $getRoot().append($createParagraphNode().setIndent(2).append(text("indented twice")))
  },
  quote: () => {
    $getRoot().append($createQuoteNode().append(text("Quoted "), text("words", "italic")))
  },
  lists: () => {
    $getRoot().append(
      list("bullet", [[text("apple")], [text("pear", "bold")]]),
      list("number", [[text("first")], [text("second")]], 3),
      list("check", [[text("done")], [text("todo")]]),
    )
  },
  nestedList: () => {
    const nested = list("bullet", [[text("inner one")], [text("inner two")]])
    $getRoot().append(list("number", [[text("outer one")], [nested], [text("outer two")]]))
  },
  links: () => {
    $getRoot().append(
      link("https://example.com/a?b=1&c=2", "plain"),
      link("https://example.com", "new tab", { target: "_blank", rel: "noreferrer", title: "A \"title\"" }),
      link("/relative/path", "relative"),
      link("mailto:someone@example.com", "mail"),
      paragraph($createAutoLinkNode("https://auto.example.com").append(text("https://auto.example.com"))),
      paragraph($createAutoLinkNode("https://unlinked.example.com", { isUnlinked: true }).append(text("unlinked"))),
    )
  },
  breaks: () => {
    $getRoot().append(paragraph(text("line one"), $createLineBreakNode(), text("line two"), $createTabNode(), text("after tab")))
  },
  horizontalRule: () => {
    $getRoot().append(paragraph(text("above")), $createHorizontalRuleNode(), paragraph(text("below")))
  },
  xss: () => {
    $getRoot().append(
      paragraph(text("<script>alert(\"x\")</script> & 'quotes'")),
      link("javascript:alert(1)", "js"),
      link(" JaVaScRiPt:alert(1)", "js mixed case"),
      link("java\tscript:alert(1)", "js with tab"),
      link("data:text/html,<script>alert(1)</script>", "data url"),
      link("vbscript:msgbox(1)", "vbscript"),
      link("https://example.com/\"><script>alert(1)</script>", "attribute breakout", { target: "\"><script>" }),
    )
  },
}

/**
 * `Localized<RichText>` values: one document per locale, each built inside an editor update. Each
 * node the editor gains is tested here under two locales, so a renderer handed a locale map is held
 * to rendering the right locale's document and falling back when a locale has none.
 */
export const LOCALIZED_BUILDERS = {
  divider: {
    en: () => {
      $getRoot().append(paragraph(text("Above the line")), $createHorizontalRuleNode(), paragraph(text("Below the line")))
    },
    de: () => {
      $getRoot().append(paragraph(text("Über der Linie")), $createHorizontalRuleNode(), paragraph(text("Unter der Linie")))
    },
  },
  code: {
    en: () => {
      $getRoot().append(
        paragraph(text("Say hello:")),
        $createCodeNode("typescript").append(text("const greeting = \"<hello>\""), $createLineBreakNode(), text("log(greeting)")),
      )
    },
    de: () => {
      $getRoot().append(
        paragraph(text("Sag hallo:")),
        $createCodeNode("typescript").append(text("const gruss = \"<hallo>\""), $createLineBreakNode(), text("log(gruss)")),
      )
    },
  },
  image: {
    en: () => {
      $getRoot().append(paragraph(text("Our shop:")), image("shop/front-en.jpg", "The shop front, with the door open"))
    },
    de: () => {
      $getRoot().append(paragraph(text("Unser Laden:")), image("shop/front-de.jpg", "Die Ladenfront mit offener Tür"))
    },
  },
  table: {
    en: () => {
      $getRoot().append(paragraph(text("Opening hours:")), table([["Day", "Hours"], ["Monday", "9 to 5"], ["Saturday", "<closed>"]]))
    },
    de: () => {
      $getRoot().append(paragraph(text("Öffnungszeiten:")), table([["Tag", "Zeiten"], ["Montag", "9 bis 17"], ["Samstag", "<geschlossen>"]]))
    },
  },
  embed: {
    en: () => {
      $getRoot().append(paragraph(text("Watch the tour:")), $createEmbedNode({ url: "https://www.youtube.com/watch?v=M7lc1UVf-VE", provider: "youtube" }))
    },
    de: () => {
      $getRoot().append(paragraph(text("Die Führung ansehen:")), $createEmbedNode({ url: "https://vimeo.com/76979871", provider: "vimeo" }))
    },
  },
}

function buildOne(nodes, name, build) {
  const editor = createEditor({
    namespace: `fixture-${name}`,
    nodes: [...new Set([...nodes, HorizontalRuleNode])],
    onError: (error) => {
      throw error
    },
  })
  registerList(editor)
  editor.update(build, { discrete: true })
  return editor.getEditorState().toJSON()
}

/**
 * Every fixture, built with `nodes` (the editor's node set) and the list transforms the editor's
 * list plugin runs, so a list carries the text format the editor gives it. A node class a builder
 * needs that is not in `nodes` is added, so a fixture can hold a node the editor does not know yet.
 */
export function buildLexicalDocuments(nodes) {
  return Object.fromEntries(Object.entries(BUILDERS).map(([name, build]) => [name, buildOne(nodes, name, build)]))
}

/** Every localized fixture: a map of locale to document, built like `buildLexicalDocuments`. */
export function buildLocalizedDocuments(nodes) {
  return Object.fromEntries(
    Object.entries(LOCALIZED_BUILDERS).map(([name, locales]) => [
      name,
      Object.fromEntries(Object.entries(locales).map(([locale, build]) => [locale, buildOne(nodes, `${name}-${locale}`, build)])),
    ]),
  )
}
