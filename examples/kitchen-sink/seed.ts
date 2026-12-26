import type { SeedContext } from "@supatype/cli/seed"

/**
 * Enough of a conference for both front ends to have something to show.
 *
 * Every write goes through `db.$sql`, which is the interesting part rather than an aside: it is raw
 * SQL in the seed's own transaction, so every rule in `schema/index.ts` that compiles to a `CHECK`
 * or a `CONSTRAINT` applies here: a talk whose `starts_at` is after its `ends_at` is refused by
 * Postgres, with no API in the way.
 * The rules that do *not* apply are the ones the API enforces: access rules and the per-field
 * validator. That asymmetry is the whole reason `constraints` exist alongside `validate`.
 *
 * `published_at` is written directly here. Through the API it is `supatype.publish`'s to set and
 * nothing else's; a seed is not going through the API, and a fixture nobody can read is not a
 * fixture.
 *
 * Talks upsert rather than skipping on conflict. `DO NOTHING` meant a re-seed kept whatever was
 * already there, so changing a time or adding an abstract had no effect and the programme showed a
 * row from an older fixture sitting at an odd time with no abstract, next to rows from the current
 * one. A seed that cannot converge is a fixture you have to drop the database to change.
 *
 * Deliberately more than the minimum. One talk and one speaker made every list in the app look
 * like a defect: a programme with a single row cannot show grouping by day, a speaker grid cannot
 * show a grid, and an empty sponsors screen is indistinguishable from a broken query. Two days,
 * three rooms, five speakers and eight talks is the smallest fixture where the layouts mean
 * anything, and one unpublished talk is what keeps the read rule visible.
 */

/**
 * This file exports a default function, which is the only shape a seed sent to a linked project may
 * have: a file with no default export runs its writes when it is imported, and the CLI refuses to
 * send one. The runner (`supatype seed`) supplies the connection and the transaction, so nothing
 * here reads `DATABASE_URL` or opens a client. `$sql` collects each statement rather than running it,
 * which is why a row's id is looked up inside the statement that needs it instead of being read back
 * into a variable.
 */

/**
 * One paragraph of Lexical state, what Studio's rich text editor saves. A rich text column has a
 * trigger that turns a plain string into this; a field inside a block is not a column, so nothing
 * normalises it and the seed writes the document itself.
 */
function paragraph(text: string): LexicalDocument {
  return lexicalDocument(paragraphNode(text))
}

type LexicalNode = Record<string, unknown>
type LexicalDocument = { root: LexicalNode }

/** What every block node carries beside its type. */
const BLOCK = { version: 1, direction: null, format: "", indent: 0 }

function textNode(text: string): LexicalNode {
  return { type: "text", version: 1, text, format: 0, detail: 0, mode: "normal", style: "" }
}

function paragraphNode(text: string): LexicalNode {
  return { type: "paragraph", ...BLOCK, textFormat: 0, textStyle: "", children: [textNode(text)] }
}

function lexicalDocument(...children: LexicalNode[]): LexicalDocument {
  return { root: { type: "root", ...BLOCK, children } }
}

/** A table whose first row is its header, as the editor's Table inserts one. */
function tableNode(rows: readonly (readonly string[])[]): LexicalNode {
  const cell = (text: string, header: boolean): LexicalNode => ({
    type: "tablecell", ...BLOCK, backgroundColor: null, colSpan: 1, rowSpan: 1, headerState: header ? 1 : 0,
    children: [paragraphNode(text)],
  })
  return {
    type: "table", ...BLOCK,
    children: rows.map((row, i) => ({ type: "tablerow", ...BLOCK, children: row.map((text) => cell(text, i === 0)) })),
  }
}

/** A code block: one text node per line, with a line break between them. */
function codeNode(language: string, lines: readonly string[]): LexicalNode {
  const children = lines.flatMap((line, i) => (i === 0 ? [textNode(line)] : [{ type: "linebreak", version: 1 }, textNode(line)]))
  return { type: "code", ...BLOCK, language, children }
}

/**
 * An image as the editor saves one: the stored file (`bucket`, `path`) and its public address,
 * never the picture itself. The talk page builds the address again from the bucket and path. Upload
 * any picture to `speaker-headshots` at `path` in Studio to see it there.
 */
function imageNode(path: string, altText: string): LexicalNode {
  const src = `/storage/v1/object/public/speaker-headshots/${path}`
  return { type: "image", version: 1, src, altText, bucket: "speaker-headshots", path, width: 1200, height: 675 }
}

/** An embed: the pasted link and its provider. The page frames it from the provider's own embed host. */
function embedNode(url: string, provider: "youtube" | "vimeo" | "codesandbox"): LexicalNode {
  return { type: "embed", version: 1, url, provider }
}

// The first talk's abstract holds every block the rich text editor writes, in both languages. Each
// language is its own document, so the French one has its own alt text, table and video.
const RICH_ABSTRACT = {
  en: lexicalDocument(
    paragraphNode("A schema that says no is cheaper than code that says sorry."),
    imageNode("talks/schemas-en.png", "A schema diagram, with the rules each table enforces"),
    tableNode([["Rule", "Where it runs"], ["Required", "The column"], ["Owner", "Row-level security"]]),
    codeNode("typescript", ["export type Talk = Model<\"talk\", {", "  title: Localized<string>", "}>"]),
    embedNode("https://www.youtube.com/watch?v=M7lc1UVf-VE", "youtube"),
  ),
  fr: lexicalDocument(
    paragraphNode("Un schéma qui dit non coûte moins cher que du code qui s'excuse."),
    imageNode("talks/schemas-fr.png", "Un schéma de base, avec les règles de chaque table"),
    tableNode([["Règle", "Où elle s'applique"], ["Obligatoire", "La colonne"], ["Propriétaire", "La sécurité par ligne"]]),
    codeNode("typescript", ["export type Talk = Model<\"talk\", {", "  title: Localized<string>", "}>"]),
    embedNode("https://vimeo.com/76979871", "vimeo"),
  ),
}

/** Each talk's abstract: the rich one for the first talk, a line of English for the rest. */
function abstractOf(slug: string, roomName: string): unknown {
  if (slug === "schemas-that-refuse-bad-data") return RICH_ABSTRACT
  return { en: `A talk in the ${roomName.toLowerCase()}, and the abstract an editor would have written.` }
}

// Each block as Studio's editor stores it: the block's name under `type`, its fields under `data`,
// and the localized fields as a locale map. Stored flat, beside `type`, a page edited in Studio and
// a page seeded here would be two different shapes, and the renderer could read only one of them.
const HERO = {
  type: "hero",
  data: {
    heading: { en: "Kitchen Sink Conference", fr: "La conférence évier de cuisine" },
    subheading: { en: "One schema, two front ends, every feature that ships." },
    cta: { label: "See the talks", href: "/talks", target: "_self" },
  },
}

const PROSE = {
  type: "prose",
  data: {
    body: { en: paragraph("Two days of people explaining how their database is laid out. Catering is adequate.") },
  },
}

const SPEAKER_GRID = { type: "speakerGrid", data: { heading: { en: "Speaking" }, limit: 6 } }

// A block nested in a block sits under the field's name in `data`, in the same shape as one in
// `Page.body`. The callout's text is localized, so it holds both languages.
const COLUMNS = {
  type: "columns",
  data: {
    cells: [
      { type: "quote", data: { quote: { en: "The database was right.", fr: "La base de données avait raison." }, attribution: "Ada Buckley" } },
      { type: "callout", data: { tone: "warning", text: { en: "Bring a charger. Sockets are scarce.", fr: "Apportez un chargeur. Les prises sont rares." } } },
    ],
  },
}

/** A block in a rich text document: the entry a `Blocks` column holds, wrapped as the editor stores it. */
function blockNode(type: string, data: Record<string, unknown>): LexicalNode {
  return { type: "supatype-block", version: 1, block: { type, data } }
}

// `Page.article` is `RichText<CalloutBlock | QuoteBlock>`: one document for both languages, so the
// callout's localized text is a language map and the paragraphs are written once.
const ARTICLE = lexicalDocument(
  paragraphNode("The programme runs over two days, with the schema clinic on the second."),
  blockNode("callout", { tone: "info", text: { en: "Doors open at nine.", fr: "Ouverture des portes à neuf heures." } }),
  paragraphNode("Lunch is provided on both days."),
  blockNode("quote", { quote: { en: "Best conference food I have had near a database.", fr: "La meilleure cuisine de conférence que j'aie goûtée près d'une base." }, attribution: "A past attendee" }),
)

/** Both conference days, relative to today so the fixture never goes stale. */
const DAY_ONE = new Date()
const DAY_TWO = new Date(Date.now() + 24 * 60 * 60 * 1000)

function isoDay(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/** A timestamp on a given day, so the programme groups rather than running past midnight. */
function at(day: Date, hour: number, minute = 0): string {
  const d = new Date(day)
  d.setHours(hour, minute, 0, 0)
  return d.toISOString()
}

const SPEAKERS = [
  {
    slug: "ada-buckley",
    name: "Ada Buckley",
    email: "ada@example.com",
    bio: {
      en: "Spends her days explaining to application servers that the database was right.",
      fr: "Passe ses journées à expliquer aux serveurs que la base de données avait raison.",
    },
    links: [{ label: "Website", href: "https://example.com/ada" }],
  },
  {
    slug: "rune-oyelaran",
    name: "Rune Oyelaran",
    email: "rune@example.com",
    // No French bio on purpose: the app must render that as absent rather than falling back.
    bio: { en: "Builds migration tools, mostly so he never has to run one by hand again." },
    links: [{ label: "Notes", href: "https://example.com/rune" }],
  },
  {
    slug: "mira-halvorsen",
    name: "Mira Halvorsen",
    email: "mira@example.com",
    bio: { en: "Has opinions about row-level security and will share them unprompted." },
    links: [],
  },
  {
    slug: "tomasz-leclerc",
    name: "Tomasz Leclerc",
    email: "tomasz@example.com",
    bio: { en: "Once dropped a production index on a Friday and lived to give this talk." },
    links: [{ label: "Blog", href: "https://example.com/tomasz" }],
  },
  {
    slug: "priya-raman",
    name: "Priya Raman",
    email: "priya@example.com",
    bio: { en: "Works on caching, and on convincing people they do not need any." },
    links: [],
  },
] as const

/** `[slug, title, speaker, room, day, hour, minutes, published]` */
const TALKS: Array<[string, string, string, string, Date, number, number, boolean]> = [
  ["schemas-that-refuse-bad-data", "Schemas that refuse bad data", "ada-buckley", "Main Hall", DAY_ONE, 9, 45, true],
  ["migrations-without-the-maintenance-window", "Migrations without the maintenance window", "rune-oyelaran", "Main Hall", DAY_ONE, 11, 60, true],
  ["row-level-security-in-anger", "Row-level security, in anger", "mira-halvorsen", "Side Room", DAY_ONE, 13, 30, true],
  ["the-index-you-did-not-need", "The index you did not need", "tomasz-leclerc", "Side Room", DAY_ONE, 14, 45, true],
  ["caching-is-a-correctness-problem", "Caching is a correctness problem", "priya-raman", "Main Hall", DAY_ONE, 16, 45, true],
  ["types-all-the-way-down", "Types all the way down", "ada-buckley", "Main Hall", DAY_TWO, 10, 60, true],
  ["realtime-without-a-message-broker", "Realtime without a message broker", "rune-oyelaran", "Workshop Room", DAY_TWO, 12, 45, true],
  // Unpublished on purpose: the pair is what makes the read rule visible in both front ends.
  ["unfinished-thoughts-on-indexes", "Unfinished thoughts on indexes", "tomasz-leclerc", "Workshop Room", DAY_TWO, 15, 45, false],
]

const ROOMS = [["Main Hall", 400], ["Side Room", 120], ["Workshop Room", 40]] as const

const SPONSORS = [
  ["Northwind Databases", "platinum", "#00684a", "https://example.com/northwind", "Managed Postgres for people who would rather not."],
  ["Tessellate Cloud", "gold", "#3b5bdb", "https://example.com/tessellate", "Regions you have heard of, and three you have not."],
  ["Cadence Analytics", "gold", "#b5179e", "https://example.com/cadence", "Dashboards nobody asked for, delivered daily."],
  ["The Local Coffee Co-op", "community", "#8a5a2b", "https://example.com/coffee", "Responsible for the only queue at this event."],
] as const

export default async function seed({ db, log }: SeedContext): Promise<void> {
  log("Seeding kitchen-sink...")

  // The singleton an editor owns in Studio, and what the app puts in its title bar. Its table is
  // named for the global rather than the model, which is what `singleton: true` does.
  db.$sql(
    `INSERT INTO _global_site_settings (id, "conferenceName", tagline, "supportEmail")
     SELECT gen_random_uuid(), 'Kitchen Sink Conference', $1::jsonb, 'hello@example.com'
     WHERE NOT EXISTS (SELECT 1 FROM _global_site_settings)`,
    [JSON.stringify({ en: "Two days of people explaining their schemas", fr: "Deux jours d'explications de schémas" })],
  )

  // `title` is `Localized<string>`, so the column is jsonb holding every language at once, not
  // text. A bare string is refused by Postgres as invalid JSON rather than stored as a one-locale
  // value, which is the right answer: a localized column with no locale key is unreadable by
  // anything that asks for a language. `summary` is not localized and stays text.
  db.$sql(
    `INSERT INTO page (title, slug, summary, body, article, published_at)
     VALUES ($1::jsonb, 'home', $2, $3::jsonb, $4::jsonb, NOW())
     ON CONFLICT (slug) DO NOTHING`,
    [
      JSON.stringify({ en: "Kitchen Sink Conference", fr: "La conférence évier de cuisine" }),
      "One schema, two front ends, every feature that ships.",
      JSON.stringify([HERO, PROSE, SPEAKER_GRID, COLUMNS]),
      JSON.stringify(ARTICLE),
    ],
  )

  // A room is inserted only when none has its name, so a re-seed keeps the ids talks already point
  // at. Talks below find their room by name inside their own statement.
  for (const [name, capacity] of ROOMS) {
    db.$sql(
      `INSERT INTO room (name, capacity)
       SELECT $1, $2::int WHERE NOT EXISTS (SELECT 1 FROM room WHERE name = $1)`,
      [name, capacity],
    )
  }

  for (const person of SPEAKERS) {
    db.$sql(
      `INSERT INTO speaker (name, slug, bio, links, email, published_at)
       VALUES ($1, $2, $3::jsonb, $4::jsonb, $5, NOW())
       ON CONFLICT (slug) DO UPDATE SET
         name = EXCLUDED.name,
         bio = EXCLUDED.bio,
         links = EXCLUDED.links,
         email = EXCLUDED.email,
         published_at = EXCLUDED.published_at`,
      [person.name, person.slug, JSON.stringify(person.bio), JSON.stringify(person.links), person.email],
    )
  }

  for (const [slug, title, speakerSlug, roomName, day, hour, minutes, published] of TALKS) {
    // The speaker and the room are looked up by their natural keys here. Were either missing, the
    // subselect is NULL and Postgres refuses the row, rather than a null foreign key slipping in.
    db.$sql(
      `INSERT INTO talk (title, slug, speaker_id, room_id, day, starts_at, ends_at, length, abstract, published_at)
       VALUES (
         $1, $2,
         (SELECT id FROM speaker WHERE slug = $3),
         (SELECT id FROM room WHERE name = $4),
         $5::date, $6::timestamptz, $7::timestamptz, $8::jsonb, $9::jsonb, $10::timestamptz
       )
       ON CONFLICT (slug) DO UPDATE SET
         title = EXCLUDED.title,
         speaker_id = EXCLUDED.speaker_id,
         room_id = EXCLUDED.room_id,
         day = EXCLUDED.day,
         starts_at = EXCLUDED.starts_at,
         ends_at = EXCLUDED.ends_at,
         length = EXCLUDED.length,
         abstract = EXCLUDED.abstract,
         published_at = EXCLUDED.published_at`,
      [
        title, slug, speakerSlug, roomName,
        isoDay(day),
        at(day, hour),
        at(day, hour, minutes),
        JSON.stringify({ ms: minutes * 60_000 }),
        JSON.stringify(abstractOf(slug, roomName)),
        published ? new Date().toISOString() : null,
      ],
    )
  }

  for (const [name, tier, brandColor, website, blurb] of SPONSORS) {
    db.$sql(
      `INSERT INTO sponsor (name, tier, "brandColor", website, blurb, published_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
       ON CONFLICT (name) DO UPDATE SET
         tier = EXCLUDED.tier,
         "brandColor" = EXCLUDED."brandColor",
         website = EXCLUDED.website,
         blurb = EXCLUDED.blurb,
         published_at = EXCLUDED.published_at`,
      [name, tier, brandColor, website, JSON.stringify({ en: blurb })],
    )
  }

  db.$sql(
    `INSERT INTO chat_message (room, body, "authorName")
     SELECT * FROM (VALUES
       ('lobby', 'Morning. Is the coffee queue always like this?', 'Mira'),
       ('lobby', 'It is the only queue here that scales linearly.', 'Rune')
     ) AS seed(room, body, author)
     WHERE NOT EXISTS (SELECT 1 FROM chat_message WHERE room = 'lobby')`,
  )

  log(
    `Done. ${SPEAKERS.length} speakers, ${TALKS.length} talks (one unpublished), ${ROOMS.length} rooms, ` +
      `${SPONSORS.length} sponsors, one page, site settings and two lobby messages.`,
  )
}
