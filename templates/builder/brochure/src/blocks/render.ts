/**
 * The block renderer. It returns HTML, so the same code draws the built page and repaints it in the
 * browser while somebody edits in Galley. The `data-supatype-*` attributes are what Galley reads.
 */
import { imageUrl } from "../lib/images"
import { blocksOf, textOf, type StoredBlock } from "./data"
import { escapeHtml, field, safeHref } from "./html"

type Renderer = (data: Record<string, unknown>) => string

function button(data: Record<string, unknown>): string {
  const href = escapeHtml(safeHref(textOf(data, "buttonHref")))
  return `<a class="button" href="${href}">${field("span", "buttonLabel", textOf(data, "buttonLabel"))}</a>`
}

const hero: Renderer = (data) =>
  field("h1", "heading", textOf(data, "heading")) +
  field("p", "subheading", textOf(data, "subheading"), ' class="lede"') +
  (textOf(data, "buttonLabel") === "" ? "" : button(data))

const text: Renderer = (data) =>
  field("h2", "heading", textOf(data, "heading")) + field("p", "body", textOf(data, "body"), ' class="prose"')

const image: Renderer = (data) => {
  const src = imageUrl(data["picture"])
  const alt = escapeHtml(textOf(data, "alt"))
  return (src === null ? "" : `<img src="${escapeHtml(src)}" alt="${alt}" loading="lazy">`) + field("p", "caption", textOf(data, "caption"), ' class="caption"')
}

const feature: Renderer = (data) =>
  field("h3", "title", textOf(data, "title")) + field("p", "body", textOf(data, "body"))

const features: Renderer = (data) =>
  field("h2", "heading", textOf(data, "heading")) +
  `<div class="grid" data-supatype-blocks="items">${renderList(blocksOf(data["items"]))}</div>`

const callToAction: Renderer = (data) => field("h2", "heading", textOf(data, "heading")) + button(data)

const BLOCKS = new Map<string, { label: string; render: Renderer }>([
  ["hero", { label: "Hero", render: hero }],
  ["text", { label: "Text", render: text }],
  ["image", { label: "Image", render: image }],
  ["features", { label: "Features", render: features }],
  ["feature", { label: "Feature", render: feature }],
  ["callToAction", { label: "Call to action", render: callToAction }],
])

function renderBlock(block: StoredBlock, index: number): string {
  const known = BLOCKS.get(block.type)
  const label = escapeHtml(known?.label ?? block.type)
  const body = known?.render(block.data) ?? ""
  return `<section class="block block-${escapeHtml(block.type)}" data-supatype-block="${index}" data-supatype-block-type="${label}">${body}</section>`
}

function renderList(blocks: StoredBlock[]): string {
  return blocks.map(renderBlock).join("")
}

/** The address of the first picture among the blocks, for a page that names no share picture. */
export function firstImage(value: unknown): string | null {
  return blocksOf(value).map((block) => imageUrl(block.data["picture"])).find((url) => url !== null) ?? null
}

/** The inner HTML of the element marked `data-supatype-blocks="body"`. */
export function renderBlocks(value: unknown): string {
  return renderList(blocksOf(value))
}
