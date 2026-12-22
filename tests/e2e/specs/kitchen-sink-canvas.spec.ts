import { expect, test, type FrameLocator, type Page } from "@playwright/test"
import { signInToStudio } from "../lib/studio-session.js"

/**
 * Studio's canvas, end to end: a page opens framed in Studio, a block is selected and moved on the
 * page itself, and the form Studio is editing holds the new order.
 *
 * Three parts talk to each other here and none of them can be faked without losing the point. The
 * marketing site marks its blocks and loads `@supatype/visual-editor`; Studio frames it, turns the
 * editing chrome on and applies what the page sends; the form is the one place the order lives. A
 * unit test of either end passes against a mock of the other, which is how a mismatch in the
 * protocol would get past both.
 *
 * Requires the marketing site on `KITCHEN_SINK_MARKETING_ORIGIN` (the stack was started with that
 * origin in `admin.livePreview`) and the seeded `home` page, which is Hero, Prose, Speaker grid.
 * Nothing is saved, so the seed is as it was afterwards.
 */
const EMAIL = process.env.STUDIO_E2E_EMAIL ?? "studio-e2e@example.com"
const PASSWORD = process.env.STUDIO_E2E_PASSWORD ?? "StudioE2E123!"
const SEEDED_ORDER = ["Hero", "Prose", "Speaker grid"]
const ANON_KEY = process.env.SUPATYPE_ANON_KEY ?? ""

/** The seeded `home` page's id, read the way any visitor reads a published page. */
async function homePageId(page: Page): Promise<string> {
  const response = await page.request.get("/rest/v1/page?slug=eq.home&select=id", { headers: { apikey: ANON_KEY } })
  expect(response.ok(), `reading the home page answered ${response.status()}`).toBe(true)
  const rows: unknown = await response.json()
  const id = Array.isArray(rows) && rows.length === 1 ? idOf(rows[0]) : undefined
  expect(id, `expected one home page, got ${JSON.stringify(rows)}`).toBeDefined()
  return id ?? ""
}

function idOf(row: unknown): string | undefined {
  if (typeof row !== "object" || row === null || !("id" in row)) return undefined
  return typeof row.id === "string" ? row.id : undefined
}

async function openHomePage(page: Page): Promise<FrameLocator> {
  await signInToStudio(page, { email: EMAIL, password: PASSWORD })
  // Straight to the record: the sidebar's labels and the list's columns are not what is under test.
  await page.goto(`/studio/models/page/${await homePageId(page)}`, { waitUntil: "domcontentloaded" })
  // The default for a saved record with blocks and a page to show: no switch pressed.
  await expect(page.getByRole("tab", { name: "Canvas", selected: true })).toBeVisible({ timeout: 30_000 })
  const frame = page.frameLocator('iframe[title="Page canvas"]')
  // The page paints the record Studio sent it, so a block on it is proof the handshake ran.
  await expect(frame.locator('[data-supatype-block="0"]')).toBeVisible({ timeout: 60_000 })
  return frame
}

/** The block types in the order the form holds them, read from the form view. */
async function formOrder(page: Page): Promise<string[]> {
  await page.getByRole("tab", { name: "Form" }).click()
  await expect(page.locator("[data-block-type]").first()).toBeVisible()
  return page.locator("[data-block-type]").allTextContents()
}

test("a block selected and moved on the page changes the form", async ({ page }) => {
  const frame = await openHomePage(page)
  await expect(frame.locator("[data-supatype-block]")).toHaveCount(3)

  // Selecting on the page opens that block's fields in the side panel.
  await frame.locator('[data-supatype-block="0"]').click()
  await expect(page.getByRole("region", { name: "Canvas panel" }).getByRole("heading", { name: "Hero" })).toBeVisible()

  // The handle the page drew moves it. It is in the page's own overlay, which Playwright reaches
  // through the open shadow root.
  await frame.getByRole("button", { name: "Move down" }).click()

  expect(await formOrder(page)).toEqual(["Prose", "Hero", "Speaker grid"])
})

test("the form is unchanged until something moves", async ({ page }) => {
  await openHomePage(page)
  expect(await formOrder(page)).toEqual(SEEDED_ORDER)
})
