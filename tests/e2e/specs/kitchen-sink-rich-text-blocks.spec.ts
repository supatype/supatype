import { expect, test, type Locator, type Page } from "@playwright/test"
import { homePageId } from "../lib/kitchen-sink-home.js"
import { signInToStudio } from "../lib/studio-session.js"

/**
 * Blocks inside a rich text field, end to end: the seeded `home` page's `article` is
 * `RichText<CalloutBlock | QuoteBlock>`, and an editor adds a block to it from the slash menu.
 *
 * The editor package, Studio's popover and the engine's admin config all have to agree for this to
 * work: the slash entry exists only when the field's `options.blockTypes` names the kinds, and the
 * popover shows the fields only when Studio gives the editor a form for them. A unit test of one
 * passes against a mock of the others.
 *
 * Requires the seeded `home` page, whose article holds one callout and one quote. Nothing is saved,
 * so the seed is as it was afterwards.
 */
const EMAIL = process.env.STUDIO_E2E_EMAIL ?? "studio-e2e@example.com"
const PASSWORD = process.env.STUDIO_E2E_PASSWORD ?? "StudioE2E123!"

/** The article's editor. The page's blocks are collapsed in the form, so it is the only one on screen. */
async function openArticle(page: Page): Promise<Locator> {
  await signInToStudio(page, { email: EMAIL, password: PASSWORD })
  await page.goto(`/studio/models/Page/${await homePageId(page)}?view=form`, { waitUntil: "domcontentloaded" })
  const editor = page.locator('[contenteditable="true"]').first()
  await expect(editor).toBeVisible({ timeout: 30_000 })
  return editor
}

test("the seeded article shows its callout and quote as cards", async ({ page }) => {
  await openArticle(page)
  await expect(page.getByLabel("Callout block")).toHaveCount(1)
  await expect(page.getByLabel("Quote block")).toHaveCount(1)
})

test("a block added from the slash menu opens its fields in a popover", async ({ page }) => {
  const editor = await openArticle(page)
  await editor.click()
  await page.keyboard.press("Control+End")
  await page.keyboard.press("Enter")
  await page.keyboard.type("/call")

  // The menu groups the kinds under "Blocks"; filtering by name leaves the callout.
  const menu = page.getByRole("listbox", { name: "Insert a block" })
  await expect(menu.getByText("Blocks", { exact: true })).toBeVisible()
  await menu.getByRole("option", { name: /callout/i }).click()

  // A second card, and the popover Studio draws for its fields. Editing them changes the card.
  await expect(page.getByLabel("Callout block")).toHaveCount(2)
  const popover = page.getByRole("dialog", { name: "Callout fields" })
  await expect(popover).toBeVisible()
  await popover.getByLabel(/^text/i).fill("Added from the slash menu")
  await page.keyboard.press("Escape")
  await expect(popover).toBeHidden()
  await expect(page.getByLabel("Callout block").last()).toContainText("Added from the slash menu")
})
