/**
 * The semantic search recipe ranks rows in a function, because the client cannot ask for nearest
 * neighbours. That is only fine for a small collection, so the recipe's own code is run here.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { isRecord, SKILL } from "./support/builder-templates.js"

type Search = (req: Request, ctx: { url: string; anonKey: string; env: Record<string, string> }) => Promise<Response>

const folder = mkdtempSync(join(tmpdir(), "semantic-search-"))
let search: Search

const isSearch = (value: unknown): value is Search => typeof value === "function"

beforeAll(async () => {
  const recipe = readFileSync(join(SKILL, "references", "recipes", "semantic-search.md"), "utf8").replace(/\r\n/g, "\n")
  const file = join(folder, "search.ts")
  writeFileSync(file, /```ts\n([\s\S]*?)```/.exec(recipe)?.[1] ?? "")
  const loaded: unknown = await import(pathToFileURL(file).href)
  const handler = isRecord(loaded) ? loaded["default"] : undefined
  if (!isSearch(handler)) throw new Error("The recipe exports no function")
  search = handler
})

afterAll(() => rmSync(folder, { recursive: true, force: true }))
afterEach(() => vi.unstubAllGlobals())

/** Runs a search over `count` stored rows and returns the answer and every request made. */
async function ask(count: number): Promise<{ answer: Response; asked: { url: string; body: string }[] }> {
  const asked: { url: string; body: string }[] = []
  const rows = Array.from({ length: count }, (_, index) => ({ id: String(index), text: `row ${index}`, embedding: [index / count] }))
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    asked.push({ url, body: init?.body ?? "" })
    return Response.json(url.includes("openai") ? { data: [{ embedding: [1] }] } : rows)
  })
  const request = new Request("https://app.example/search", { method: "POST", headers: { Authorization: "Bearer t" }, body: '{"query":"q"}' })
  const answer = await search(request, { url: "https://api.example", anonKey: "a", env: { OPENAI_API_KEY: "k" } })
  return { answer, asked }
}

describe("semantic search recipe", () => {
  it("asks for short vectors and no more rows than it can rank", async () => {
    const { answer, asked } = await ask(3)
    expect(asked.find((one) => one.url.includes("openai"))?.body).toContain('"dimensions":256')
    expect(asked.find((one) => one.url.includes("/rest/"))?.url).toContain("limit=201")
    expect(await answer.json()).toMatchObject({ results: [{ id: "2" }, { id: "1" }, { id: "0" }] })
    expect(readFileSync(join(SKILL, "references", "recipes", "vector-fields.md"), "utf8")).toContain("Vector<256>")
  })

  it("says so rather than ranking part of a collection that has outgrown it", async () => {
    const { answer } = await ask(201)
    expect(answer.status).toBe(422)
    expect(await answer.text()).toContain("up to 200 documents")
  })
})
