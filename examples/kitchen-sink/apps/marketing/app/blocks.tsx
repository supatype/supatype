import React from "react"
import { RichText, blockProps, blocksProps, type RichTextBlockProps, type RichTextBlocks } from "@supatype/react"
import type { TableRow } from "@supatype/client"
import { localized } from "@/lib/localized"

/**
 * The block vocabulary, rendered.
 *
 * `Page.body` is `Blocks<HeroBlock | ProseBlock | SpeakerGridBlock | ColumnsBlock>`, a closed set an editor
 * arranges, not a rich-text column with pasted HTML in it. The payoff is here: each block has a
 * known shape, so rendering is a switch rather than sanitising someone's markup.
 *
 * Each entry is `{ type, data }`, the block's fields under `data`, which is what Studio's editor
 * writes and what the generated row type says. The text fields are localized, so they hold every
 * language at once and the page picks one.
 *
 * Every block carries `blockProps` and the container `blocksProps`, which is all Studio's canvas
 * needs to find them: the page marks the blocks in the order they are stored, and the visual editor
 * draws the handles on whatever is marked.
 */
type PageBlocks = TableRow<"page">["body"]
type PageBlock = PageBlocks[number]
type DataOf<T extends PageBlock["type"]> = Extract<PageBlock, { type: T }>["data"]
type BlockProps<T extends PageBlock["type"]> = { data: DataOf<T>; locale: string }

/** The languages the project declares, which tells `RichText` which values in a block are language maps. */
const LOCALES = ["en", "fr"]

export function Blocks({ blocks, locale }: { blocks: PageBlocks; locale: string }): React.ReactElement {
  return (
    <div {...blocksProps("body")}>
      {blocks.map((block, index) => (
        <div key={index} {...blockProps("body", index, block.type)}>
          <BlockView block={block} locale={locale} />
        </div>
      ))}
    </div>
  )
}

function BlockView({ block, locale }: { block: PageBlock; locale: string }): React.ReactElement {
  // A page seeded before blocks kept their fields under `data` stores them beside `type`. Said
  // plainly rather than rendered as an empty section; UPGRADING.md has the SQL that moves them.
  if (typeof block.data !== "object" || block.data === null) {
    return <p className="ks-error">This {block.type} block has no data. Re-seed the page or save it again in Studio.</p>
  }
  switch (block.type) {
    case "hero":
      return <Hero data={block.data} locale={locale} />
    case "prose":
      return <Prose data={block.data} locale={locale} />
    case "speakerGrid":
      return <SpeakerGrid data={block.data} locale={locale} />
    case "columns":
      return <Columns data={block.data} locale={locale} />
    // Unreachable through Studio, which offers only the declared blocks. A hand-written seed can
    // still store another, and a section that vanishes silently is worse than one that says why.
    default:
      return <p className="ks-error">Unknown block type</p>
  }
}

function Hero({ data, locale }: BlockProps<"hero">): React.ReactElement {
  const subheading = localized(data.subheading, locale)
  return (
    <section className="ks-hero">
      <h2>{localized(data.heading, locale) ?? "Untitled"}</h2>
      {subheading !== null && <p className="ks-lede">{subheading}</p>}
      {data.cta !== undefined && <a className="ks-cta" href={data.cta.href}>{data.cta.label}</a>}
    </section>
  )
}

function Prose({ data, locale }: BlockProps<"prose">): React.ReactElement {
  return <RichText content={localized(data.body, locale)} className="ks-prose" />
}

function SpeakerGrid({ data, locale }: BlockProps<"speakerGrid">): React.ReactElement {
  return (
    <section className="ks-grid">
      <h3>{localized(data.heading, locale) ?? "Speakers"}</h3>
      <p className="ks-muted">Showing up to {data.limit}, bounded by `Between&lt;Int, 3, 24&gt;` in the schema.</p>
    </section>
  )
}

type CellBlock = DataOf<"columns">["cells"][number]

/**
 * A row of blocks, each in its own column. `cells` is a `Blocks<>` field inside a block, so this
 * container sits inside the block that holds it: the visual editor reads the longer path from that
 * nesting, and a block dragged here moves only among its neighbours.
 */
function Columns({ data, locale }: BlockProps<"columns">): React.ReactElement {
  return (
    <div className="ks-columns" {...blocksProps("cells")}>
      {data.cells.map((cell, index) => (
        <div key={index} {...blockProps("cells", index, cell.type)}>
          <CellView cell={cell} locale={locale} />
        </div>
      ))}
    </div>
  )
}

function CellView({ cell, locale }: { cell: CellBlock; locale: string }): React.ReactElement {
  switch (cell.type) {
    case "callout":
      return <Callout tone={cell.data.tone} text={localized(cell.data.text, locale)} />
    case "quote":
      return <Quote quote={localized(cell.data.quote, locale)} attribution={cell.data.attribution ?? null} />
    case "prose":
      return <Prose data={cell.data} locale={locale} />
    default:
      return <p className="ks-error">Unknown block type</p>
  }
}

function Callout({ tone, text }: { tone: "info" | "warning"; text: string | null }): React.ReactElement {
  return <aside className={tone === "warning" ? "ks-callout ks-callout--warning" : "ks-callout"}>{text ?? ""}</aside>
}

function Quote({ quote, attribution }: { quote: string | null; attribution: string | null }): React.ReactElement {
  return (
    <blockquote className="ks-quote">
      <p>{quote ?? ""}</p>
      {attribution !== null && <footer>{attribution}</footer>}
    </blockquote>
  )
}

/** A field of a block in a document is whatever was stored, so say what is there rather than assume. */
function textOf(data: RichTextBlockProps["data"], field: string): string | null {
  const value = data[field]
  return typeof value === "string" ? value : null
}

function CalloutInDocument({ data }: RichTextBlockProps): React.ReactElement {
  return <Callout tone={data["tone"] === "warning" ? "warning" : "info"} text={textOf(data, "text")} />
}

function QuoteInDocument({ data }: RichTextBlockProps): React.ReactElement {
  return <Quote quote={textOf(data, "quote")} attribution={textOf(data, "attribution")} />
}

/** The components for the blocks `Page.article` allows, by block name. */
const ARTICLE_BLOCKS: RichTextBlocks = { callout: CalloutInDocument, quote: QuoteInDocument }

/**
 * `Page.article`: rich text with callouts and quotes between its paragraphs. `locales` is what lets
 * `RichText` turn a callout's `{ en, fr }` text into the reader's language, falling back to English.
 */
export function Article({ content, locale }: { content: TableRow<"page">["article"]; locale: string }): React.ReactElement | null {
  return <RichText content={content} locale={locale} fallbackLocale="en" locales={LOCALES} blocks={ARTICLE_BLOCKS} className="ks-prose" />
}
