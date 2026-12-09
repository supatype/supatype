import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  createClient,
  forgetRegisteredModelKeys,
  registerModelKeys,
  type AnyDatabase,
  type SupatypeClient,
} from "@supatype/client"

/**
 * What every framework binding owes `"increment"` and `"decrement"`: the operation reaches the
 * client's own `increment` and `decrement`, with the filter and select the binding was given.
 *
 * Shared by the Vue, Svelte and Solid suites, over a real client built from the package the
 * bindings import. Not named `*.test.ts`, so vitest's default include does not collect it as a suite.
 */
export type IncrementOperation = "increment" | "decrement"

/** One binding's mutation, made for `operation` on the `points` table and called once. */
export type MutateOnce = (
  client: SupatypeClient<AnyDatabase>,
  operation: IncrementOperation,
  data: Record<string, unknown>,
  options: { filter: Record<string, unknown>; select?: string },
) => Promise<{ data: unknown; error: unknown }>

interface Sent {
  url: string
  method: string
  body: unknown
}

const ID = "7b1f115e-418d-4e92-91d0-f199ebd06e5e"

/** A server that answers the function with the new value and a read with the row. */
function stubServer(): Sent[] {
  const sent: Sent[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
      sent.push({ url, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : null })
      const answer = url.endsWith("/rpc/increment") ? { points: 9 } : [{ points: 8 }]
      return new Response(JSON.stringify(answer), { status: 200, headers: { "Content-Type": "application/json" } })
    }),
  )
  return sent
}

export function describeIncrementBinding(name: string, mutateOnce: MutateOnce): void {
  describe(`${name}: increment and decrement`, () => {
    beforeEach(() => registerModelKeys({ version: 1, tables: { points: { primaryKey: "id" } } }))
    afterEach(() => {
      forgetRegisteredModelKeys()
      vi.unstubAllGlobals()
    })
    const client = (): SupatypeClient<AnyDatabase> => createClient<AnyDatabase>({ url: "http://localhost:9999", anonKey: "anon" })

    it("passes increment through, sending the amounts for the row the filter names", async () => {
      const sent = stubServer()
      const result = await mutateOnce(client(), "increment", { points: 5 }, { filter: { id: ID } })
      expect(sent).toEqual([
        {
          url: "http://localhost:9999/rest/v1/rpc/increment",
          method: "POST",
          body: { model_table: "points", record_id: ID, deltas: { points: 5 }, returning: false },
        },
      ])
      expect(result).toEqual({ data: null, error: null })
    })

    it("passes decrement through with the sign flipped", async () => {
      const sent = stubServer()
      await mutateOnce(client(), "decrement", { points: 5 }, { filter: { id: ID } })
      expect(sent[0]?.body).toMatchObject({ deltas: { points: -5 } })
    })

    it("returns the row, with the new value, when select names columns", async () => {
      stubServer()
      const result = await mutateOnce(client(), "increment", { points: 1 }, { filter: { id: ID }, select: "points" })
      expect(result).toEqual({ data: [{ points: 9 }], error: null })
    })
  })
}
