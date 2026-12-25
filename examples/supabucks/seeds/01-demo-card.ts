import type { SeedContext } from "@supatype/cli/seed"
import { MENU, REWARDS, type MenuItem, type Reward } from "../src/catalog"

/**
 * A loyalty card with some history, for the demo account, so the app has something to show on its
 * first sign-in. Run it with `pnpm seed`.
 *
 * Every row in this schema belongs to a sign-in user: `customer.id` is the user's id and each
 * `activity` names its user. A seed cannot create sign-in users, and the id `supatype admin
 * create-user` gives one is not known when this file is written, so these writes find the demo
 * account by its email inside the seed's own transaction, through `db.$sql`. Create the account
 * first (see the README); with no such account the statements match nothing and write nothing.
 *
 * Re-running is safe: the card is upserted to the totals below, and an activity row is added only
 * when the account has none with the same label.
 */
export const DEMO_EMAIL = "demo@supabucks.test"

/** What the demo customer bought, and how many days ago. */
const PURCHASES: Array<{ item: MenuItem | undefined; daysAgo: number }> = [
  { item: MENU[0], daysAgo: 9 },
  { item: MENU[2], daysAgo: 6 },
  { item: MENU[1], daysAgo: 3 },
  { item: MENU[5], daysAgo: 1 },
]

/** What the demo customer spent stars on. */
const REDEMPTIONS: Array<{ reward: Reward | undefined; daysAgo: number }> = [{ reward: REWARDS[0], daysAgo: 2 }]

// The card, with a bio written only when the account has none, so a bio the demo user wrote stays.
const CUSTOMER_SQL = `
  insert into customer (id, name, stars, "lifetimeStars", bio)
  select u.id, $2, $3::int, $4::int, $5::jsonb from auth.users u where u.email = $1
  on conflict (id) do update set stars = excluded.stars, "lifetimeStars" = excluded."lifetimeStars",
    bio = coalesce(customer.bio, excluded.bio)`

type LexicalNode = Record<string, unknown>

/** What every block node carries beside its type. */
const BLOCK = { version: 1, direction: null, format: "", indent: 0 }

const text = (value: string): LexicalNode => ({ type: "text", version: 1, text: value, format: 0, detail: 0, mode: "normal", style: "" })
const paragraph = (value: string): LexicalNode => ({ type: "paragraph", ...BLOCK, textFormat: 0, textStyle: "", children: [text(value)] })

/** A table whose first row is its header, as the editor's Table inserts one. */
function table(rows: readonly (readonly string[])[]): LexicalNode {
  const cell = (value: string, header: boolean): LexicalNode => ({
    type: "tablecell", ...BLOCK, backgroundColor: null, colSpan: 1, rowSpan: 1, headerState: header ? 1 : 0,
    children: [paragraph(value)],
  })
  return { type: "table", ...BLOCK, children: rows.map((row, i) => ({ type: "tablerow", ...BLOCK, children: row.map((v) => cell(v, i === 0)) })) }
}

/**
 * The demo customer's bio, with the blocks the rich text editor writes: a table, a code block, a
 * divider and an embed. The profile screen shows it, and its editor offers each of them under "/".
 */
const DEMO_BIO = {
  root: {
    type: "root", ...BLOCK,
    children: [
      paragraph("Here most mornings before work. My usual week:"),
      table([["Day", "Order"], ["Monday", "Flat white"], ["Friday", "Mocha, extra shot"]]),
      paragraph("My order, exactly, for the new barista:"),
      { type: "code", ...BLOCK, language: "json", children: [text('{ "drink": "flat white", "milk": "oat", "shots": 2 }')] },
      { type: "horizontalrule", version: 1 },
      paragraph("How I learned to pour a heart:"),
      { type: "embed", version: 1, url: "https://www.youtube.com/watch?v=M7lc1UVf-VE", provider: "youtube" },
    ],
  },
}

/** One activity row for the demo account, unless it already has one with this label. */
function activitySql(kind: "earn" | "redeem"): string {
  return `
  insert into activity (auth_user_id, customer_id, kind, label, emoji, stars, amount, created_at)
  select u.id, u.id, '${kind}', $2, $3, $4::int, ${kind === "earn" ? "$6::int" : "null"},
         now() - make_interval(days => $5::int)
  from auth.users u
  where u.email = $1
    and not exists (select 1 from activity a where a.auth_user_id = u.id and a.label = $2)`
}

export default function seed({ db, log }: SeedContext): void {
  log(`seeding the loyalty card of ${DEMO_EMAIL}; nothing is written if that account does not exist`)

  const earned = PURCHASES.reduce((sum, { item }) => sum + (item?.stars ?? 0), 0)
  const spent = REDEMPTIONS.reduce((sum, { reward }) => sum + (reward?.cost ?? 0), 0)
  // The card first: every activity row names it.
  db.$sql(CUSTOMER_SQL, [DEMO_EMAIL, "Demo Customer", earned - spent, earned, JSON.stringify(DEMO_BIO)])

  for (const { item, daysAgo } of PURCHASES) {
    if (item === undefined) continue
    db.$sql(activitySql("earn"), [DEMO_EMAIL, item.label, item.emoji, item.stars, daysAgo, item.amount])
  }
  for (const { reward, daysAgo } of REDEMPTIONS) {
    if (reward === undefined) continue
    db.$sql(activitySql("redeem"), [DEMO_EMAIL, reward.name, reward.emoji, -reward.cost, daysAgo])
  }
}
