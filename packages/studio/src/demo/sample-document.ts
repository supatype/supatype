import type { AdminConfig, BlockTypeConfig, FieldConfig, ModelConfig } from "../config.js"

/**
 * The sample record the Galley demo edits: the product page for Galley itself, so the page being read is the page being edited. It is plain data, so
 * the demo needs no backend, and Reset can hand back a fresh copy of it.
 */

export const DEMO_LOCALE = "en"

/** A field with the defaults the engine writes. */
function field(name: string, label: string, widget: FieldConfig["widget"], extra: Partial<FieldConfig> = {}): FieldConfig {
  return { name, label, widget, required: false, localized: false, ...extra }
}

const HERO: BlockTypeConfig = {
  name: "hero",
  label: "Hero",
  icon: "layout",
  description: "A large opening heading with a line beneath it.",
  fields: [field("heading", "Heading", "text"), field("subheading", "Subheading", "textarea")],
}

const PROSE: BlockTypeConfig = {
  name: "prose",
  label: "Prose",
  icon: "text",
  description: "Paragraphs, headings, lists and links, written like a document.",
  fields: [field("text", "Text", "richtext")],
}

const CALLOUT: BlockTypeConfig = {
  name: "callout",
  label: "Callout",
  icon: "megaphone",
  description: "A short note that stands out from the text around it.",
  fields: [field("title", "Title", "text"), field("body", "Body", "textarea")],
}

const QUOTE: BlockTypeConfig = {
  name: "quote",
  label: "Quote",
  icon: "type",
  description: "A pulled quote with the name of who said it.",
  fields: [field("quote", "Quote", "textarea"), field("author", "Author", "text")],
}

const IMAGE: BlockTypeConfig = {
  name: "image",
  label: "Image",
  icon: "image",
  description: "A picture with a caption.",
  // The picture itself is in the block's data, not a field: a text field would be drawn as the
  // block's heading, and the demo has no storage for an image field to read. The site draws it.
  fields: [field("caption", "Caption", "textarea"), field("alt", "Alt text", "textarea")],
}

const COLUMNS: BlockTypeConfig = {
  name: "columns",
  label: "Columns",
  icon: "grid",
  description: "Blocks set side by side. Any block can go inside.",
  fields: [field("cells", "Columns", "blocks", { options: { blockTypes: [PROSE, CALLOUT, QUOTE] } })],
}

export const DEMO_BLOCK_TYPES: BlockTypeConfig[] = [HERO, PROSE, CALLOUT, QUOTE, COLUMNS, IMAGE]

export const DEMO_MODEL: ModelConfig = {
  name: "page",
  label: "Page",
  labelPlural: "Pages",
  tableName: "pages",
  apiPath: "/rest/v1/pages",
  primaryKey: "id",
  fields: [
    field("title", "Title", "text", { required: true }),
    field("slug", "Slug", "slug", { options: { from: "title" } }),
    field("summary", "Summary", "textarea"),
    field("body", "Body", "blocks", { options: { blockTypes: DEMO_BLOCK_TYPES } }),
    field("footnote", "Footnote", "richtext"),
  ],
  listColumns: ["title"],
  searchFields: ["title"],
  publishable: false,
  versions: null,
  softDelete: false,
  timestamps: false,
  hasHooks: false,
}

/** The record's bookkeeping fields, shown under "Record info". */
export const DEMO_META_FIELDS: FieldConfig[] = [
  field("created_at", "Created at", "datetime", { readOnly: true }),
  field("updated_at", "Updated at", "datetime", { readOnly: true }),
]

export const DEMO_CONFIG: AdminConfig = { models: [DEMO_MODEL], globals: [], navigation: [] }

type Block = { type: string; data: Record<string, unknown> }

/** A text node as the editor saves it. */
function textNode(value: string): unknown {
  return { type: "text", version: 1, text: value, detail: 0, format: 0, mode: "normal", style: "" }
}

/** A paragraph or heading node holding one run of text. */
function element(type: "paragraph" | "heading", value: string, extra: Record<string, unknown>): unknown {
  return { type, version: 1, direction: null, format: "", indent: 0, ...extra, children: [textNode(value)] }
}

const paragraph = (line: string): unknown => element("paragraph", line, { textFormat: 0, textStyle: "" })
const heading = (line: string): unknown => element("heading", line, { tag: "h2" })

/** Rich text content in the editor's saved shape. */
function doc(...children: unknown[]): unknown {
  return { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children } }
}

/** The illustration, emitted as a file beside the demo so no storage or signed link is involved. */
export const ILLUSTRATION = new URL("./assets/galley-editor.svg", import.meta.url).href

function prose(...children: unknown[]): Block {
  return { type: "prose", data: { text: doc(...children) } }
}

function openingBlocks(): Block[] {
  return [
    { type: "hero", data: { heading: "Write pages the way they read", subheading: "Galley is the block editor inside Supatype Studio. You arrange real blocks, and your site renders exactly those." } },
    prose(paragraph("Most editors make you fill in a form and hope the page comes out right. Galley puts the page in front of you: click a heading and type, drag a block to move it, press the plus to add another.")),
    { type: "image", data: { src: ILLUSTRATION, alt: "The Galley editor: a page of blocks with a settings sidebar beside it", caption: "One page, its blocks, and the settings for whichever one you picked." } },
  ]
}

function featureBlocks(): Block[] {
  return [
    prose(heading("Blocks as they read"), paragraph("A hero looks like a hero and a quote looks like a quote while you write it. Switch to Blocks for a quiet document, or to Form when you want every field in a list.")),
    prose(heading("A sidebar for the block"), paragraph("Select any block and its settings open under the Block tab, beside the record's own details, drafts and history. The page stays on screen while you change them.")),
    {
      type: "columns",
      data: {
        cells: [
          { type: "callout", data: { title: "On your own page", body: "Galley edits your site's real page in place, with your styles and your components." } },
          { type: "callout", data: { title: "Typed from your schema", body: "The blocks you can add are the ones your schema defines, with the fields and types you gave them." } },
        ],
      },
    },
  ]
}

function closingBlocks(): Block[] {
  return [
    { type: "quote", data: { quote: "The page you are reading is the document you are editing.", author: "Galley" } },
    prose(heading("Go on, click around"), paragraph("Change this sentence, drag the quote above it, or add a block of your own. Reset brings the page back.")),
  ]
}

/** A new copy of the sample record, so editing one never changes what Reset restores. */
export function sampleRecord(): Record<string, unknown> {
  return {
    title: "Say hello to Galley",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-20T16:30:00Z",
    slug: "say-hello-to-galley",
    summary: "A full-screen editor for the pages in your Supatype project. This page is the document.",
    body: [...openingBlocks(), ...featureBlocks(), ...closingBlocks()],
    footnote: doc(paragraph("Everything here runs in your browser on the same components as Studio. Nothing you type is saved.")),
  }
}
