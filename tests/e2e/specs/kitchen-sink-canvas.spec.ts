import { expect, test, type FrameLocator, type Page } from "@playwright/test"
import { homePageId } from "../lib/kitchen-sink-home.js"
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
 * origin in `admin.livePreview`) and the seeded `home` page, which is Hero, Prose, Speaker grid and
 * Columns, the last holding a quote and a callout. Nothing is saved, so the seed is as it was afterwards.
 */
const EMAIL = process.env.STUDIO_E2E_EMAIL ?? "studio-e2e@example.com"
const PASSWORD = process.env.STUDIO_E2E_PASSWORD ?? "StudioE2E123!"
const SEEDED_ORDER = ["Hero", "Prose", "Speaker grid", "Columns"]

/** The blocks directly in the page's `body`, as against those nested inside a Columns block. */
const TOP_LEVEL = '[data-supatype-blocks="body"] > [data-supatype-block]'
/** The blocks inside the Columns block's `cells`: one level down, so a path of two indexes. */
const CELLS = '[data-supatype-blocks="cells"] > [data-supatype-block]'

async function openHomePage(page: Page): Promise<FrameLocator> {
  await signInToStudio(page, { email: EMAIL, password: PASSWORD })
  // Straight to the record: the sidebar's labels and the list's columns are not what is under test.
  // A record with blocks opens in Galley by default, so the canvas is named in the address.
  await page.goto(`/studio/models/Page/${await homePageId(page)}?view=canvas`, { waitUntil: "domcontentloaded" })
  await expect(page.getByRole("tab", { name: "Canvas", selected: true })).toBeVisible({ timeout: 30_000 })
  const frame = page.frameLocator('iframe[title="Page canvas"]')
  // The page paints the record Studio sent it, so a block on it is proof the handshake ran.
  await expect(frame.locator(TOP_LEVEL).first()).toBeVisible({ timeout: 60_000 })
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
  await expect(frame.locator(TOP_LEVEL)).toHaveCount(4)

  // Selecting on the page opens that block's fields in the sidebar's Block tab.
  await frame.locator(TOP_LEVEL).first().click()
  await expect(page.getByRole("complementary", { name: "Record metadata" }).getByRole("heading", { name: "Hero" })).toBeVisible()

  // The handle the page drew moves it. It is in the page's own overlay, which Playwright reaches
  // through the open shadow root.
  await frame.getByRole("button", { name: "Move down" }).click()

  expect(await formOrder(page)).toEqual(["Prose", "Hero", "Speaker grid", "Columns"])
})

test("a block nested in Columns moves within its own list and the form holds the new order", async ({ page }) => {
  const frame = await openHomePage(page)
  const cells = frame.locator(CELLS)
  await expect(cells).toHaveCount(2)

  // The first cell is the quote. Selecting it opens the nested block's own fields in the sidebar, with
  // a Level 2 badge, because the page marked it inside the Columns block and so gave it a path of two.
  await cells.first().click()
  const panel = page.getByRole("complementary", { name: "Record metadata" })
  await expect(panel.getByRole("heading", { name: "Quote" })).toBeVisible()
  await expect(panel.getByText("Level 2")).toBeVisible()

  // Moving it down swaps it with its neighbour in `cells` and leaves the four top-level blocks alone.
  await frame.getByRole("button", { name: "Move down" }).click()
  await expect(frame.locator(TOP_LEVEL)).toHaveCount(4)
  await expect(cells.first()).toContainText("Bring a charger")

  // The form holds it: open the Columns block there and read its cells in order.
  await page.getByRole("tab", { name: "Form" }).click()
  await page.locator("[data-block-header]").filter({ hasText: "Columns" }).click()
  await expect(page.locator("[data-block-title]").filter({ hasText: /charger|database was right/ })).toHaveText([
    /Bring a charger/,
    /The database was right/,
  ])
})

test("the form is unchanged until something moves", async ({ page }) => {
  await openHomePage(page)
  expect(await formOrder(page)).toEqual(SEEDED_ORDER)
})
