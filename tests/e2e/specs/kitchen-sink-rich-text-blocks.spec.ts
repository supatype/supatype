import { expect, test, type Locator, type Page } from "@playwright/test"
import { homePageId } from "../lib/kitchen-sink-home.js"
import { signInToStudio } from "../lib/studio-session.js"

/**
 * Blocks inside a rich text field, end to end: the seeded `home` page's `article` is
 * `RichText<CalloutBlock | QuoteBlock>`, and an editor adds a block to it from the slash menu.
 *
 * The editor package, Studio's sidebar and the engine's admin config all have to agree for this to
 * work: the slash entry exists only when the field's `options.blockTypes` names the kinds, and the
 * sidebar shows the block's settings only when the editor hands Studio the selected block. A unit test of one
 * passes against a mock of the others.
 *
 * Requires the seeded `home` page, whose article holds one callout and one quote. Nothing is saved,
 * so the seed is as it was afterwards.
 */
const EMAIL = process.env.STUDIO_E2E_EMAIL ?? "studio-e2e@example.com"
const PASSWORD = process.env.STUDIO_E2E_PASSWORD ?? "StudioE2E123!"

/** The article's editor, by name: the form draws the page's blocks open, and a Prose block has an editor too. */
async function openArticle(page: Page): Promise<Locator> {
  await signInToStudio(page, { email: EMAIL, password: PASSWORD })
  await page.goto(`/studio/models/Page/${await homePageId(page)}?view=form`, { waitUntil: "domcontentloaded" })
  const editor = page.getByRole("textbox", { name: "Article" })
  await expect(editor).toBeVisible({ timeout: 30_000 })
  return editor
}

test("the seeded article shows its callout and quote as cards", async ({ page }) => {
  await openArticle(page)
  await expect(page.getByLabel("Callout block")).toHaveCount(1)
  await expect(page.getByLabel("Quote block")).toHaveCount(1)
})

test("a block added from the slash menu opens its fields", async ({ page }) => {
  const editor = await openArticle(page)
  await editor.click()
  await page.keyboard.press("Control+End")
  await page.keyboard.press("Enter")
  await page.keyboard.type("/call")

  // The menu groups the kinds under "Blocks"; filtering by name leaves the callout.
  const menu = page.getByRole("listbox", { name: "Insert a block" })
  await expect(menu.getByText("Blocks", { exact: true })).toBeVisible()
  await menu.getByRole("option", { name: /callout/i }).click()

  // A second card, selected: its text is typed in the card, its settings are in the sidebar.
  await expect(page.getByLabel("Callout block")).toHaveCount(2)
  const added = page.getByLabel("Callout block").last()
  const panel = page.getByRole("complementary", { name: "Record metadata" })
  await expect(panel.getByRole("heading", { name: "Callout" })).toBeVisible()

  await added.getByRole("textbox", { name: "Text" }).fill("Added from the slash menu")
  await expect(added.getByRole("textbox", { name: "Text" })).toHaveValue("Added from the slash menu")
  await panel.getByRole("combobox", { name: "Tone" }).selectOption("warning")
  await expect(added).toContainText("warning")
  // The other callout is as it was.
  await expect(page.getByLabel("Callout block").first().getByRole("textbox", { name: "Text" })).toHaveValue("Doors open at nine.")
})
