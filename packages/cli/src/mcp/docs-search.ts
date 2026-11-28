/**
 * Keyword search over the docs embedded in the CLI (`llms-full.txt`, as a generated module, so a
 * compiled binary needs no file beside it).
 *
 * The file is split at its `##` and `###` headings and ranked with BM25, with a title match
 * counting for more than a body match. Nothing here reads the network or prints.
 */
import { LLMS_FULL_TEXT } from "../generated/llms-docs.js"

/** One heading's worth of the docs. */
export interface DocSection {
  title: string
  body: string
}

/** A section that matched, with the part of it around the match. */
export interface DocHit {
  title: string
  excerpt: string
  score: number
}

const BM25_K1 = 1.5
const BM25_B = 0.75
/** A word in a title is worth this many in the body. */
const TITLE_WEIGHT = 3
const EXCERPT_CHARS = 400
/** How many documentation sections `search_docs` answers with. */
export const DOC_RESULTS = 5
const HEADING = /^(#{2,3})\s+(.+?)\s*$/
const FENCE = /^\s*(```|~~~)/

/** Splits docs text at `##` and `###` headings; a `#` line inside a code fence is not a heading. */
export function splitSections(text: string): DocSection[] {
  const sections: DocSection[] = []
  let current: { title: string; lines: string[] } = { title: "Overview", lines: [] }
  let fenced = false
  const flush = (): void => {
    const body = current.lines.join("\n").trim()
    if (body !== "") sections.push({ title: current.title, body })
  }
  for (const line of text.split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced
    const heading = fenced ? null : HEADING.exec(line)
    if (heading?.[2] === undefined) {
      current.lines.push(line)
      continue
    }
    flush()
    current = { title: heading[2], lines: [] }
  }
  flush()
  return sections
}

/** Lower-case words and numbers, split on anything else (dots and dashes in names included). */
function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+/g) ?? []
}

function termCounts(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1)
  return counts
}

interface IndexedSection {
  section: DocSection
  counts: Map<string, number>
  length: number
}

/** The sections with their word counts, built once per corpus. */
interface SearchIndex {
  items: IndexedSection[]
  averageLength: number
}

function buildIndex(sections: DocSection[]): SearchIndex {
  const items = sections.map((section) => {
    const title = tokenize(section.title)
    const tokens = [...tokenize(section.body), ...title.flatMap((word) => Array<string>(TITLE_WEIGHT).fill(word))]
    return { section, counts: termCounts(tokens), length: tokens.length }
  })
  return { items, averageLength: items.reduce((sum, item) => sum + item.length, 0) / items.length }
}

/** The part of a section around the first query word in it, or its start when none is found. */
function excerptFor(body: string, terms: string[]): string {
  const lower = body.toLowerCase()
  const at = terms.map((term) => lower.indexOf(term)).filter((i) => i >= 0)
  const first = at.length === 0 ? 0 : Math.min(...at)
  const start = Math.max(0, first - 80)
  const slice = body.slice(start, start + EXCERPT_CHARS).replace(/\s+/g, " ").trim()
  return `${start > 0 ? "..." : ""}${slice}${start + EXCERPT_CHARS < body.length ? "..." : ""}`
}

/** How much a term is worth: rarer in the corpus, higher. */
function inverseFrequency(items: IndexedSection[], term: string): number {
  const withTerm = items.filter((other) => other.counts.has(term)).length
  return Math.log(1 + (items.length - withTerm + 0.5) / (withTerm + 0.5))
}

function bm25(item: IndexedSection, terms: Map<string, number>, averageLength: number): number {
  let score = 0
  for (const [term, idf] of terms) {
    const tf = item.counts.get(term) ?? 0
    if (tf === 0) continue
    score += (idf * tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * item.length) / averageLength))
  }
  return score
}

function searchIndex(searchable: SearchIndex, query: string, limit: number): DocHit[] {
  const words = [...new Set(tokenize(query))]
  const { items, averageLength } = searchable
  if (words.length === 0 || items.length === 0) return []
  const terms = new Map(words.map((term) => [term, inverseFrequency(items, term)] as const))
  const hits: DocHit[] = []
  for (const item of items) {
    const score = bm25(item, terms, averageLength)
    if (score > 0) hits.push({ title: item.section.title, excerpt: excerptFor(item.section.body, words), score })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit)
}

/** The best `limit` sections for `query`, best first; none when no section has any query word. */
export function searchSections(sections: DocSection[], query: string, limit: number): DocHit[] {
  return searchIndex(buildIndex(sections), query, limit)
}

let cached: SearchIndex | undefined

/** The embedded docs, split and counted once. */
function bundledIndex(): SearchIndex {
  cached ??= buildIndex(splitSections(LLMS_FULL_TEXT))
  return cached
}

/** `search_docs`: the top sections of the bundled docs for `query`. */
export function searchDocs(query: string, limit = DOC_RESULTS): DocHit[] {
  return searchIndex(bundledIndex(), query, limit)
}
