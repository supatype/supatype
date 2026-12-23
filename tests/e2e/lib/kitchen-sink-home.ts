import { expect, type Page } from "@playwright/test"

/**
 * The kitchen sink's seeded `home` page, found the way any visitor reads a published page. Two specs
 * open the same record, one on its canvas and one on its rich text, so the lookup lives here.
 */
const ANON_KEY = process.env.SUPATYPE_ANON_KEY ?? ""

function idOf(row: unknown): string | undefined {
  if (typeof row !== "object" || row === null || !("id" in row)) return undefined
  return typeof row.id === "string" ? row.id : undefined
}

/** The seeded `home` page's id. */
export async function homePageId(page: Page): Promise<string> {
  const response = await page.request.get("/rest/v1/page?slug=eq.home&select=id", { headers: { apikey: ANON_KEY } })
  expect(response.ok(), `reading the home page answered ${response.status()}`).toBe(true)
  const rows: unknown = await response.json()
  const id = Array.isArray(rows) && rows.length === 1 ? idOf(rows[0]) : undefined
  expect(id, `expected one home page, got ${JSON.stringify(rows)}`).toBeDefined()
  return id ?? ""
}
