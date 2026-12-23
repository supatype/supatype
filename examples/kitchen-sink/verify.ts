/**
 * The surfaces a browser cannot assert, asserted headlessly.
 *
 * Playwright can see that a page rendered. It cannot tell a realtime socket that delivers from one
 * that merely opens, an access rule that filters from a query that happened to match nothing, or a
 * transform that resized from a CDN echoing the original. Each of those looks identical from the
 * outside until something waits for the difference, with a deadline, and exits non-zero.
 *
 *   pnpm dev       # in one terminal: Postgres, the schema, the stack
 *   pnpm seed
 *   pnpm verify    # in another
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { createClient } from "./supatype/generated/client"

/**
 * From `.env`, which `pnpm verify` loads. 18473 is the first port `supatype dev` tries, not this
 * project's: several examples share the range and each writes the one it got back to its own
 * `.env`. Defaulting to 18473 without reading that file points these assertions at whichever other
 * example is running, which passes or fails for reasons that have nothing to do with this one.
 */
const KONG_PORT = process.env["SUPATYPE_KONG_PORT"] ?? "18473"
const URL = process.env["SUPATYPE_URL"] ?? `http://127.0.0.1:${KONG_PORT}`
const DEADLINE_MS = Number(process.env["KITCHEN_SINK_DEADLINE_MS"] ?? 30_000)

function anonKey(): string {
  const fromEnv = process.env["SUPATYPE_ANON_KEY"] ?? process.env["ANON_KEY"]
  if (fromEnv) return fromEnv
  const env = readFileSync(resolve(import.meta.dirname, ".env"), "utf8")
  const match = env.match(/^ANON_KEY=(.*)$/m)
  if (!match) throw new Error("no ANON_KEY in .env: run `supatype dev` first")
  return match[1]!.trim().replace(/^"|"$/g, "")
}

/** The `type` of each top-level block of a saved Lexical document, or none when it is not one. */
function topLevelTypes(document: unknown): unknown[] {
  const root = isRecord(document) ? document["root"] : undefined
  const children = isRecord(root) ? root["children"] : undefined
  return Array.isArray(children) ? children.map((node: unknown) => (isRecord(node) ? node["type"] : undefined)) : []
}

/** A JSON body whose keys can be read; anything else is checked as missing them. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const failures: string[] = []
function check(ok: boolean, label: string, detail = ""): void {
  if (ok) {
    console.log(`  ok   ${label}`)
  } else {
    console.error(`  FAIL ${label}${detail ? `: ${detail}` : ""}`)
    failures.push(label)
  }
}

async function main(): Promise<void> {
  const key = anonKey()
  const anon = createClient({ url: URL, anonKey: key })

  console.log("==> the read rule is the filter")
  const { data: publicTalks, error: talkError } = await anon.from("talk").select()
  if (talkError) throw new Error(`reading talks as anon: ${talkError.message}`)
  const titles = (publicTalks ?? []).map((t) => (t as { title: string }).title)
  // The seed writes two talks and publishes one. Nothing here filters on `published_at`: if the
  // draft appears, the rule is not being enforced, which a query with a filter would have hidden.
  check(
    titles.includes("Schemas that refuse bad data"),
    "anon reads the published talk",
    `saw ${JSON.stringify(titles)}`,
  )
  check(
    !titles.includes("Unfinished thoughts on indexes"),
    "anon cannot read the unpublished talk",
    `saw ${JSON.stringify(titles)}`,
  )

  // The seed publishes seven talks across two days. A count rather than a spot-check, because the
  // programme groups by day and a fixture that collapsed to one day would still pass the two
  // assertions above while making the screen meaningless.
  check(
    (publicTalks ?? []).length >= 5,
    "the programme has enough published talks to group",
    `saw ${(publicTalks ?? []).length}`,
  )

  console.log("\n==> the surfaces the app renders, which nothing asserted before")
  const { data: speakers, error: speakerError } = await anon.from("speaker").select()
  if (speakerError) throw new Error(`reading speakers as anon: ${speakerError.message}`)
  check((speakers ?? []).length >= 3, "speakers are readable and seeded", `saw ${(speakers ?? []).length}`)

  // Localization asserted where it is decided rather than where it is displayed. The API hands back
  // every language at once; a speaker seeded with only English must not acquire a French bio.
  // A locale holds a document, not the prose it was seeded with. `bio` is localized rich text, so
  // the engine's normalising trigger wraps each locale's value into a Lexical document on the way
  // in. Asserting a string here passed only while no trigger existed, and would now be asserting
  // that the column still holds what the types say it cannot.
  type LocaleDocuments = Record<string, { root?: unknown } | undefined>
  const ada = (speakers ?? []).find((s) => (s as { name: string }).name === "Ada Buckley") as
    | { bio?: LocaleDocuments | null }
    | undefined
  const rune = (speakers ?? []).find((s) => (s as { name: string }).name === "Rune Oyelaran") as
    | { bio?: LocaleDocuments | null }
    | undefined
  check(
    ada?.bio?.["en"]?.root !== undefined,
    "a seeded bio survives a re-seed as a document",
    JSON.stringify(ada?.bio),
  )
  check(
    rune?.bio?.["fr"] === undefined,
    "an untranslated bio stays untranslated",
    `saw ${JSON.stringify(rune?.bio)}`,
  )

  // The first talk's abstract holds every block the editor writes, in English and French. The
  // normalising trigger leaves a document alone, so each block must come back as it was seeded.
  const { data: richTalks, error: richTalkError } = await anon.from("talk").select("abstract").eq("slug", "schemas-that-refuse-bad-data")
  if (richTalkError) throw new Error(`reading a talk as anon: ${richTalkError.message}`)
  const row: unknown = richTalks?.[0]
  const abstract = isRecord(row) && isRecord(row["abstract"]) ? row["abstract"] : {}
  for (const locale of ["en", "fr"]) {
    const blocks = topLevelTypes(abstract[locale])
    check(
      ["image", "table", "code", "embed"].every((type) => blocks.includes(type)),
      `the ${locale} abstract keeps its image, table, code block and embed`,
      `saw ${JSON.stringify(blocks)}`,
    )
  }

  const { data: sponsors, error: sponsorError } = await anon.from("sponsor").select()
  if (sponsorError) throw new Error(`reading sponsors as anon: ${sponsorError.message}`)
  const sponsorNames = (sponsors ?? []).map((s) => (s as { name: string }).name)
  // `Sponsor.name` is Unique, so a re-seed cannot duplicate a row. Without it the seed had no key
  // to conflict on and every run inserted another copy, which the app then rendered three times.
  check(
    new Set(sponsorNames).size === sponsorNames.length,
    "re-seeding does not duplicate sponsors",
    `saw ${JSON.stringify(sponsorNames)}`,
  )

  const { data: settings, error: settingsError } = await anon.from("_global_site_settings").select()
  if (settingsError) throw new Error(`reading site settings as anon: ${settingsError.message}`)
  check(
    (settings ?? []).length === 1,
    "the singleton holds exactly one row",
    `saw ${(settings ?? []).length}`,
  )

  console.log("\n==> a signed-in caller")
  const email = `verify-${Date.now()}@example.com`
  const { error: signUpError } = await anon.auth.signUp({ email, password: "correct-horse-battery" })
  if (signUpError) throw new Error(`sign up: ${signUpError.message}`)
  check(true, `signed up ${email}`)

  console.log("\n==> realtime delivers a row, not just a socket")
  const body = `hello at ${new Date().toISOString()}`
  let status = "never reported"
  const arrived = new Promise<boolean>((resolveArrived) => {
    const sub = anon.from("chat_message").subscribe(
      (payload) => {
        if ((payload.new as { body?: string } | null)?.body === body) {
          sub.unsubscribe()
          resolveArrived(true)
        }
      },
      { event: "INSERT" },
    )
    sub.channel.subscribe((s) => { status = s })
    setTimeout(() => resolveArrived(false), DEADLINE_MS)
  })

  const subscribedBy = Date.now() + 15_000
  while (status !== "SUBSCRIBED" && Date.now() < subscribedBy) {
    await new Promise((r) => setTimeout(r, 100))
  }
  check(status === "SUBSCRIBED", "the channel subscribed", status)

  const { error: insertError } = await anon.from("chat_message").insert({ room: "lobby", body })
  if (insertError) throw new Error(`writing a chat message: ${insertError.message}`)
  check(await arrived, "the insert reached the subscriber", `within ${DEADLINE_MS}ms`)

  console.log("\n==> three refusals, in three different places")
  // All three must refuse. A write that succeeds here is the interesting failure: it means a rule
  // the schema states is not being enforced, which no amount of sending valid values would reveal.
  const refusals: [string, string][] = [
    ["a bound (MaxLength)", "x".repeat(600)],
    ["a model constraint (Length >= 2)", "x"],
    ["a validator (no shouting)", "HELLO EVERYONE"],
  ]
  for (const [what, body] of refusals) {
    const { error: refused } = await anon.from("chat_message").insert({ room: "lobby", body })
    check(refused !== null, `${what} refuses the write`, "the write was ACCEPTED")
  }

  console.log("\n==> realtime: what is not a row")
  // postgres_changes above carried what was written down. These carry what was not: presence is
  // who is here now, broadcast is a message with no database behind it. Both are separate paths
  // through the socket, and a stack with healthy replication can still fail them.
  const room = `lobby:verify-${Date.now()}`
  const rx = anon.realtime.channel(room)
  // A second client, because broadcast is delivery to *other* subscribers: the server does not
  // echo to the sender, and there is no `self` option to ask it to, which matches every other
  // implementation of this. Asserting it with one client asserted a loopback that is not offered,
  // and failed for that reason rather than because broadcast was broken.
  const tx = createClient({ url: URL, anonKey: key }).realtime.channel(room)
  const gotBroadcast = new Promise<boolean>((res) => {
    rx.onBroadcast("typing", () => res(true))
    setTimeout(() => res(false), DEADLINE_MS)
  })
  const gotPresence = new Promise<boolean>((res) => {
    rx.onPresence((event) => { if (event.joins.length > 0) res(true) })
    setTimeout(() => res(false), DEADLINE_MS)
  })
  await new Promise<void>((res) => {
    rx.subscribe((s) => { if (s === "SUBSCRIBED") res() })
    setTimeout(res, 15_000)
  })
  await new Promise<void>((res) => {
    tx.subscribe((s) => { if (s === "SUBSCRIBED") res() })
    setTimeout(res, 15_000)
  })
  rx.track({ who: "verify" })
  tx.broadcast("typing", { who: "verify-sender" })
  check(await gotPresence, "a presence join is delivered", `within ${DEADLINE_MS}ms`)
  check(await gotBroadcast, "a broadcast reaches another subscriber", `within ${DEADLINE_MS}ms`)
  rx.unsubscribe()
  tx.unsubscribe()

  console.log("\n==> storage: upload, transform, remove")
  const bucket = anon.storage.from("speaker-headshots")
  const path = `verify/${Date.now()}.png`
  // A one-pixel PNG: the smallest thing the transformer can be asked to re-encode.
  const png = Uint8Array.from(
    atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="),
    (c) => c.charCodeAt(0),
  )
  const { error: uploadError } = await bucket.upload(path, new Blob([png], { type: "image/png" }), {
    contentType: "image/png",
    upsert: true,
  })
  check(uploadError === null, "uploaded to a bucket whose create rule is BucketLoggedIn", uploadError?.message)

  const plain = bucket.getPublicUrl(path).data.publicUrl
  const resized = bucket.getPublicUrl(path, {
    transform: { width: 16, height: 16, format: "webp" },
  }).data.publicUrl
  check(plain !== resized, "the transform produces a different URL", plain)

  const [plainRes, resizedRes] = await Promise.all([fetch(plain), fetch(resized)])
  check(plainRes.ok, "the object is served", String(plainRes.status))
  check(
    resizedRes.ok && resizedRes.headers.get("content-type") !== plainRes.headers.get("content-type"),
    "the transformed object is re-encoded, not echoed",
    `${plainRes.headers.get("content-type")} vs ${resizedRes.headers.get("content-type")}`,
  )

  const { error: removeError } = await bucket.remove([path])
  check(removeError === null, "removed it again", removeError?.message)

  console.log("\n==> a private bucket is private")
  // The public bucket above is reachable by URL alone. This one must not be: a public URL into
  // `ticket-files` is a 400 or 403 for everybody, and a signed URL is the only way in. Asserting
  // the refusal matters more than asserting the success: a bucket that reads as public would pass
  // every happy-path test ever written against it.
  const tickets = anon.storage.from("ticket-files")
  const privatePath = `verify/${Date.now()}.pdf`
  const { error: pdfUploadError } = await tickets.upload(
    privatePath,
    new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46])], { type: "application/pdf" }),
    { contentType: "application/pdf", upsert: true },
  )
  check(pdfUploadError === null, "a signed-in caller can write to the private bucket", pdfUploadError?.message)

  const publicAttempt = await fetch(tickets.getPublicUrl(privatePath).data.publicUrl)
  check(!publicAttempt.ok, "the public URL into a private bucket is refused", String(publicAttempt.status))

  const { data: signed, error: signError } = await tickets.createSignedUrl(privatePath, 60)
  check(signError === null && typeof signed?.signedUrl === "string", "a signed URL is minted", signError?.message)
  if (signed?.signedUrl) {
    const viaSigned = await fetch(signed.signedUrl)
    check(viaSigned.ok, "the signed URL reaches the object", String(viaSigned.status))
  }
  await tickets.remove([privatePath])

  console.log("\n==> the edge function answers")
  const ping = await fetch(`${URL}/functions/v1/ping`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: "{}",
  })
  check(ping.ok, "ping invoked", String(ping.status))

  // Whether the deployment handed the worker a database URL, which `ping` reports as a boolean
  // rather than returning the credential.
  //
  // Asserted in both directions from one expectation, because the interesting failure is not "no
  // database URL": it is a project that set SUPATYPE_FUNCTIONS_DB_URL and got nothing, which is
  // what happened for as long as the compose generator omitted the variable entirely. A check that
  // only accepted `false` would have passed throughout.
  const wantDbUrl = process.env["EXPECT_FUNCTION_DB_URL"] === "1"
  const pingBody = await ping.json().catch(() => null)
  const hasDbUrl = isRecord(pingBody) ? pingBody["hasDbUrl"] : undefined
  check(
    hasDbUrl === wantDbUrl,
    wantDbUrl
      ? "the function was handed the database URL the project opted into"
      : "the function has no database URL, which is the default",
    `hasDbUrl=${String(hasDbUrl)}, expected ${String(wantDbUrl)}`,
  )

  // The gate, not the happy path: issue-ticket refuses an anon Bearer with a 401 rather than
  // writing a ticket owned by nobody. A function that wrote first and checked later would pass a
  // test that only looked for a 2xx.
  const anonIssue = await fetch(`${URL}/functions/v1/issue-ticket`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: "{}",
  })
  check(anonIssue.status === 401, "issue-ticket refuses an anon caller", String(anonIssue.status))

  // And the happy path: the same function, called by the user signed up above, issues a ticket.
  // It writes with the service role, so this fails with "This route was not granted the service
  // role." unless `functions.serviceRole` in supatype.config.ts names it.
  const { data: signedIn } = await anon.auth.getSession()
  const signedIssue = await fetch(`${URL}/functions/v1/issue-ticket`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${signedIn.session?.accessToken ?? ""}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  })
  const issued = await signedIssue.json()
  check(
    signedIssue.status === 201 && isRecord(issued) && typeof issued["reference"] === "string",
    "issue-ticket issues a ticket to a signed-in caller",
    `${signedIssue.status} ${JSON.stringify(issued)}`,
  )

  console.log("")
  if (failures.length > 0) {
    console.error(`FAIL: ${failures.length} of the checks above did not hold`)
    process.exit(1)
  }
  console.log("PASS: access rules, realtime delivery, storage round trip and functions")
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
