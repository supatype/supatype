"use client"

// A client file because of `field`: the editable rich text is a client component, and the block
// components it draws with are functions, which a Server Component cannot pass to one.

import React from "react"
import { RichText, type RichTextBlockProps, type RichTextBlocks } from "@supatype/react"
import type { TableRow } from "@supatype/client"
import { Callout, Quote } from "./asides"

/** The languages the project declares, which tells `RichText` which values in a block are language maps. */
const LOCALES = ["en", "fr"]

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
 * `field` names the column, so Studio's visual editor can edit the text in place.
 */
export function Article({ content, locale }: { content: TableRow<"page">["article"]; locale: string }): React.ReactElement | null {
  return <RichText field="article" content={content} locale={locale} fallbackLocale="en" locales={LOCALES} blocks={ARTICLE_BLOCKS} className="ks-prose" />
}
