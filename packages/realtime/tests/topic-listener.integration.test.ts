import { afterAll, beforeAll, describe, expect, it } from "vitest"
import pg from "pg"
import { PgTopicListener } from "../src/topic-nudge.js"

/**
 * The listener against a real Postgres: a NOTIFY on `pg_topics_stamped` reaches `onStamp`, and a
 * backend that is terminated is replaced and listened on again.
 *
 * Needs `DATABASE_URL`. Skips otherwise. It does not need `pg_topics`: the notification is sent by hand.
 */
const databaseUrl = process.env["DATABASE_URL"]

describe.skipIf(!databaseUrl)("PgTopicListener against Postgres", () => {
  let admin: pg.Client
  let listener: PgTopicListener
  const stamps: string[] = []

  const until = async (check: () => boolean): Promise<void> => {
    const deadline = Date.now() + 10_000
    while (!check()) {
      if (Date.now() > deadline) throw new Error("timed out")
      await new Promise((r) => setTimeout(r, 50))
    }
  }

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: databaseUrl })
    await admin.connect()
    listener = PgTopicListener.forDatabase(databaseUrl ?? "", () => {})
    listener.start((payload) => stamps.push(payload))
    // The listener is up once a notification it sends gets through.
    await until(() => {
      void admin.query("SELECT pg_notify('pg_topics_stamped', 'topics.ready')")
      return stamps.includes("topics.ready")
    })
    stamps.length = 0
  })

  afterAll(async () => {
    await listener.stop()
    await admin.end()
  })

  it("passes on a NOTIFY's payload", async () => {
    await admin.query("SELECT pg_notify('pg_topics_stamped', 'topics.order_events')")
    await until(() => stamps.includes("topics.order_events"))
    expect(stamps).toContain("topics.order_events")
  })

  it("listens again after its backend is terminated", async () => {
    await admin.query(
      "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE query LIKE 'LISTEN pg_topics_stamped%' AND pid <> pg_backend_pid()",
    )
    await until(() => {
      void admin.query("SELECT pg_notify('pg_topics_stamped', 'topics.after_restart')")
      return stamps.includes("topics.after_restart")
    })
    expect(stamps).toContain("topics.after_restart")
  })
})
