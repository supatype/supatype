import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { errorMessage } from "../src/error-message.js"
import { extractSchemaAstFromTypes } from "@supatype/schema-extract/type-extractor"

/**
 * `Queue<>` declarations: what they extract to (the `queues` of the schema AST the engine reads) and
 * every way one is refused at extract time.
 */

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const HEADER = [
  `import type { Model, UUID, Timestamp, Queue, Topic, LoggedIn, Public, Private, Role, Any, Not,`,
  `  Owner } from "@supatype/types"`,
  `export type Order = Model<{ id: UUID }, { access: { read: LoggedIn } }>`,
].join("\n")

function extract(body: string) {
  const dir = mkdtempSync(join(tmpdir(), "supatype-queue-"))
  dirs.push(dir)
  const path = join(dir, "schema.ts")
  writeFileSync(path, `${HEADER}\n${body}\n`, "utf8")
  return extractSchemaAstFromTypes(path, dir)
}

function refusal(body: string): string {
  try {
    extract(body)
  } catch (err: unknown) {
    return errorMessage(err)
  }
  throw new Error("the schema was accepted")
}

/** A queue with a message and the given further options. */
const queueWith = (options: string): string => `export type Q = Queue<"q", { message: { a: string }; ${options} }>`

const SEND_WELCOME = `export type SendWelcome = Queue<"send-welcome", {
  message: {
    userId: UUID
    locale: "en" | "de"
  }
  visibility: "30 seconds"
  attempts: 5
  backoff: "10 seconds"
  retention: "7 days"
  partitions: 4
  access: {
    send: Any<[Private, Role<"api">]>
    receive: Role<"worker">
  }
  handler: {
    function: "send-welcome"
    batch: 10
    timeout: 30000
  }
}>`

describe("extracting a Queue", () => {
  it("emits the AST of the declaration in the contract", () => {
    expect(extract(SEND_WELCOME)?.queues).toEqual([
      {
        name: "send-welcome",
        message: [
          { name: "userId", type: { kind: "uuid" }, optional: false },
          { name: "locale", type: { kind: "literals", values: ["en", "de"] }, optional: false },
        ],
        visibility: "30 seconds",
        attempts: 5,
        backoff: "10 seconds",
        retention: "7 days",
        partitions: 4,
        access: {
          send: { type: "any", rules: [{ type: "private" }, { type: "role", roles: ["api"] }] },
          receive: { type: "role", roles: ["worker"] },
        },
        handler: { function: "send-welcome", batch: 10, timeout: 30000 },
      },
    ])
  })

  it("leaves out what the declaration leaves out, for the engine to default", () => {
    expect(extract(`export type Q = Queue<"q", { message: { a: string } }>`)?.queues).toEqual([
      { name: "q", message: [{ name: "a", type: { kind: "string" }, optional: false }], access: {} },
    ])
    expect(extract(queueWith(`handler: { function: "f" }`))?.queues?.[0]?.handler).toEqual({ function: "f" })
  })

  it("reads a message of every type, and one given as a type alias", () => {
    const body = [
      `type Job = { at: Timestamp; n?: number; ok: boolean; o: { ids: UUID[] } }`,
      `export type Q = Queue<"q", { message: Job }>`,
    ].join("\n")
    expect(extract(body)?.queues?.[0]?.message).toEqual([
      { name: "at", type: { kind: "timestamp" }, optional: false },
      { name: "n", type: { kind: "number" }, optional: true },
      { name: "ok", type: { kind: "boolean" }, optional: false },
      { name: "o", type: { kind: "object", fields: [{ name: "ids", type: { kind: "array", items: { kind: "uuid" } }, optional: false }] }, optional: false },
    ])
  })

  it("emits no queues key for a schema with none", () => {
    expect(extract(`export type T = Topic<"t", { event: { a: string } }>`)).not.toHaveProperty("queues")
  })

  it("lets a topic and a queue share a name, since they are in two schemas", () => {
    const ast = extract(`export type T = Topic<"mail", { event: { a: string } }>\nexport type Q = Queue<"mail", { message: { a: string } }>`)
    expect([ast?.topics?.[0]?.name, ast?.queues?.[0]?.name]).toEqual(["mail", "mail"])
  })

  it("keeps the order of declaration", () => {
    const ast = extract(`export type B = Queue<"b", { message: { a: string } }>\nexport type A = Queue<"a", { message: { a: string } }>`)
    expect(ast?.queues?.map((q) => q.name)).toEqual(["b", "a"])
  })

  it("takes a backoff of nothing, which retries at once", () => {
    expect(extract(queueWith(`backoff: "0 seconds"`))?.queues?.[0]?.backoff).toBe("0 seconds")
  })

  it("lets batch-1 and batch1 stand together, since the client tells them apart", () => {
    const ast = extract(`export type A = Queue<"batch-1", { message: { a: string } }>\nexport type B = Queue<"batch1", { message: { a: string } }>`)
    expect(ast?.queues?.map((q) => q.name)).toEqual(["batch-1", "batch1"])
  })

  it("takes partitions and batch at their bounds", () => {
    expect(extract(queueWith(`partitions: 1024; attempts: 1; handler: { function: "f"; batch: 100; timeout: 1 }`))?.queues).toHaveLength(1)
    expect(extract(queueWith(`partitions: 1; handler: { function: "f"; batch: 1 }`))?.queues).toHaveLength(1)
  })
})

describe("refusing a Queue", () => {
  it.each([
    ["no message", `export type Q = Queue<"q", { attempts: 2 }>`, `Queue "q" needs a message`],
    ["no config", `export type Q = Queue<"q">`, `Queue "q": Queue<"q", ...> needs a config object`],
    ["a name that cannot be a table name", `export type Q = Queue<"Send Mail", { message: { a: string } }>`, "A Queue<> name must be a string literal"],
    ["a message field type a queue cannot hold", `export type Q = Queue<"q", { message: { at: Date } }>`, `Queue "q": the message field "at" has the type \`Date\`, which a queue message cannot hold`],
    ["a message member that is not a field", `export type Q = Queue<"q", { message: { [k: string]: string } }>`, `Queue "q": the message has a member that is not a plain`],
    ["a row-bound rule", queueWith(`access: { send: Owner<"a"> }`), `Queue "q": the send rule uses a`],
    ["a row-bound rule nested", queueWith(`access: { receive: Not<Owner<"a">> }`), `Queue "q": the receive rule uses a`],
    ["a topic operation", queueWith(`access: { publish: Public }`), `Queue "q": access has "publish". A queue has two operations: send or receive.`],
    ["a topic option", queueWith(`key: "a"`), `Queue "q": "key" is not a queue option`],
    ["zero partitions", queueWith(`partitions: 0`), `Queue "q": partitions must be a whole number literal from 1 to 1024`],
    ["too many partitions", queueWith(`partitions: 1025`), "partitions must be"],
    ["partitions that are not a number", queueWith(`partitions: "4"`), "partitions must be"],
    ["zero attempts", queueWith(`attempts: 0`), `Queue "q": attempts must be a whole number literal of 1 or more`],
    ["half an attempt", queueWith(`attempts: 1.5`), "attempts must be"],
    ["a negative attempts", queueWith(`attempts: -1`), "attempts must be"],
    ["a visibility with no unit", queueWith(`visibility: "30"`), `Queue "q": visibility must be a count and a unit`],
    ["a backoff in an unknown unit", queueWith(`backoff: "10 months"`), "backoff must be a count and a unit"],
    ["a retention of nothing", queueWith(`retention: "0 days"`), "retention must be a count and a unit"],
    ["a visibility of nothing", queueWith(`visibility: "0 seconds"`), "visibility must be a count and a unit"],
    ["a doubled separator", `export type Q = Queue<"send__mail", { message: { a: string } }>`, "A Queue<> name must be"],
    ["a trailing separator", `export type Q = Queue<"send-", { message: { a: string } }>`, "A Queue<> name must be"],
    ["a retention that is not a literal", queueWith(`retention: string`), "retention must be a count and a unit"],
    ["a handler with no function", queueWith(`handler: { batch: 2 }`), `Queue "q": handler.function must name an edge function`],
    ["a handler that is not an object", queueWith(`handler: "f"`), `Queue "q": handler must be an object`],
    ["a batch of zero", queueWith(`handler: { function: "f"; batch: 0 }`), `Queue "q": handler.batch must be a whole number literal from 1 to 100`],
    ["a batch over 100", queueWith(`handler: { function: "f"; batch: 101 }`), "handler.batch must be"],
    ["a timeout of zero", queueWith(`handler: { function: "f"; timeout: 0 }`), `Queue "q": handler.timeout must be a whole number literal of 1 or more`],
    ["an unknown handler setting", queueWith(`handler: { function: "f"; retries: 3 }`), `Queue "q": "retries" is not a handler setting`],
  ])("refuses %s", (_what, body, message) => {
    expect(refusal(body)).toContain(message)
  })

  it.each([
    ["the same name twice", "mail", "mail"],
    ["names that become one table", "send-mail", "send_mail"],
    ["a digit part written two ways", "batch-2", "batch_2"],
  ])("refuses %s", (_what, first, second) => {
    const body = `export type A = Queue<"${first}", { message: { a: string } }>\nexport type B = Queue<"${second}", { message: { a: string } }>`
    expect(refusal(body)).toContain(`Queues "${first}" and "${second}"`)
  })

  it("refuses a topic name the client could not call, as it does a queue's", () => {
    expect(refusal(`export type A = Topic<"batch--1", { event: { a: string } }>`)).toContain("A Topic<> name must be")
  })

})
