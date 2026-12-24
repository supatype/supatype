import type { AdminConfig, BlockTypeConfig, FieldConfig, ModelConfig } from "../config.js"

/**
 * The sample record the Galley demo edits: a launch page for Galley itself. It is plain data, so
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
  fields: [field("src", "Image address", "text"), field("alt", "Alt text", "text"), field("caption", "Caption", "text")],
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

/** Rich text content in the editor's saved shape: one paragraph per string. */
function paragraphs(...lines: string[]): unknown {
  const text = (value: string): unknown => ({ type: "text", version: 1, text: value, detail: 0, format: 0, mode: "normal", style: "" })
  const paragraph = (line: string): unknown => ({
    type: "paragraph", version: 1, direction: null, format: "", indent: 0, textFormat: 0, textStyle: "", children: [text(line)],
  })
  return { root: { type: "root", version: 1, direction: null, format: "", indent: 0, children: lines.map(paragraph) } }
}

function sampleBlocks(): Block[] {
  return [
    { type: "hero", data: { heading: "Write pages the way they read", subheading: "Galley is the block editor inside Supatype Studio." } },
    { type: "prose", data: { text: paragraphs("Click any block to edit it where it sits. Its settings open in the sidebar, under the Block tab.", "Drag a block by its handle to move it, or press the plus to add another.") } },
    { type: "callout", data: { title: "Typed from your schema", body: "The blocks you can add are the ones your schema defines, with the fields you gave them." } },
    {
      type: "columns",
      data: {
        cells: [
          { type: "quote", data: { quote: "It feels like writing in a document, and it saves like a database.", author: "A Supatype user" } },
          { type: "prose", data: { text: paragraphs("Columns hold blocks of their own, so a layout is just data.") } },
        ],
      },
    },
  ]
}

/** A new copy of the sample record, so editing one never changes what Reset restores. */
export function sampleRecord(): Record<string, unknown> {
  return {
    title: "Say hello to Galley",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-20T16:30:00Z",
    slug: "say-hello-to-galley",
    summary: "A full-screen editor for the pages in your Supatype project.",
    body: sampleBlocks(),
    footnote: paragraphs("Everything on this page is a live Studio component. Nothing you type here is saved."),
  }
}
