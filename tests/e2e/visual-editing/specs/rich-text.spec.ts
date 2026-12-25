import type { Server } from "node:http"
import { expect, test, type Frame, type Page } from "@playwright/test"
import { STUDIO, STUDIO_PORT, UNTRUSTED, UNTRUSTED_PORT } from "../page/ports.js"
import { serve } from "../page/stub-studio.js"

/**
 * The in-page rich text editor over the kitchen sink marketing app in a real browser. Set
 * SHOT_DIR to keep screenshots of the page at rest and with a block hovered.
 */
const ARTICLE = '[data-supatype-field="article"]'
const PROSE = '[data-supatype-field="body"][data-supatype-richtext]'
const CHROME = "supatype-richtext-chrome"
const SHOT_DIR = process.env["SHOT_DIR"]

let servers: Server[] = []
test.beforeAll(async () => { servers = await Promise.all([serve(STUDIO_PORT), serve(UNTRUSTED_PORT)]) })
test.afterAll(() => { for (const server of servers) server.close() })

interface Sent {
  type: string
  field?: string
  path?: unknown
  sub?: string
  value?: unknown
  features?: string[]
  x?: number
  y?: number
  default?: boolean
}

/** What the stub Studio's page script puts on its window. */
declare global {
  interface Window {
    log: Sent[]
    sendLive(): void
    edit(on: boolean): void
    pwned?: unknown
  }
}

const sent = (page: Page, type: string): Promise<Sent[]> => page.evaluate((wanted) => window.log.filter((m) => m.type === wanted), type)

const sendLive = (page: Page): Promise<void> => page.evaluate(() => window.sendLive())
const setEditing = (page: Page, on: boolean): Promise<void> => page.evaluate((value) => window.edit(value), on)

/** Frame the page from `origin` and give it the record. */
async function open(page: Page, origin = STUDIO): Promise<Frame> {
  await page.setViewportSize({ width: 1100, height: 720 })
  await page.goto(origin)
  const frame = page.frames().find((f) => f.url().includes("/preview/"))
  if (frame === undefined) throw new Error("no page frame")
  await expect(frame.getByText("This page needs a preview link")).toBeVisible()
  // The server's HTML is up before React listens, so send until the record shows.
  await expect(async () => {
    await sendLive(page)
    await expect(frame.locator(ARTICLE)).toBeVisible({ timeout: 500 })
  }).toPass()
  return frame
}

async function editing(page: Page): Promise<Frame> {
  const frame = await open(page)
  await setEditing(page, true)
  await expect(frame.locator(ARTICLE)).toHaveAttribute("contenteditable", "true")
  await expect(frame.locator(`${ARTICLE} .ks-callout`)).toBeVisible()
  return frame
}

/** The computed styles of a mount and its paragraphs that would show a box or a change of type. */
const looks = (frame: Frame): Promise<string[]> =>
  frame.evaluate((selector) => {
    const mount = document.querySelector(selector)
    const elements = mount === null ? [] : [mount, ...mount.querySelectorAll("p")]
    const wanted = ["outline-style", "border-top-width", "border-left-width", "box-shadow", "font-family", "font-size", "line-height", "margin-top", "padding-left", "color", "background-color"]
    return elements.map((element) => wanted.map((name) => `${name}:${getComputedStyle(element).getPropertyValue(name)}`).join(";"))
  }, ARTICLE)

/** Characters before the caret within the article's first paragraph, or -1 when the caret is elsewhere. */
const caretOffset = (frame: Frame): Promise<number> =>
  frame.evaluate((selector) => {
    const first = document.querySelector(`${selector} p`)
    const selection = getSelection()
    if (first === null || selection === null || selection.anchorNode === null || !first.contains(selection.anchorNode)) return -1
    const range = document.createRange()
    range.selectNodeContents(first)
    range.setEnd(selection.anchorNode, selection.anchorOffset)
    return range.toString().length
  }, ARTICLE)

async function caretToEnd(page: Page, frame: Frame): Promise<void> {
  await frame.locator(`${ARTICLE} p`).first().click()
  await page.keyboard.press("End")
}

test("the page says it can edit rich text", async ({ page }) => {
  await open(page)
  expect((await sent(page, "supatype:ready"))[0]?.features).toContain("richtext")
})

test("at rest editing adds no border, outline or shadow and keeps the site's fonts", async ({ page }) => {
  const frame = await open(page)
  const before = await looks(frame)
  await setEditing(page, true)
  await expect(frame.locator(ARTICLE)).toHaveAttribute("contenteditable", "true")
  await expect(frame.locator(`${ARTICLE} .ks-callout`)).toBeVisible()
  await page.mouse.move(1090, 710)
  expect(await looks(frame)).toEqual(before)
  await expect(frame.locator(`${PROSE} p`)).toHaveText("Prose inside a block.")
  await expect(frame.locator(`${CHROME} [data-su-hover-gutter]`)).toHaveCount(0)
  await expect(frame.locator(`${CHROME} [role="toolbar"]`)).toHaveCount(0)
  if (SHOT_DIR !== undefined) await page.screenshot({ path: `${SHOT_DIR}/page-rt-rest.png` })
})

test("typing 20 keys posts field-input and the caret holds through the echoes", async ({ page }) => {
  const frame = await editing(page)
  await caretToEnd(page, frame)
  await page.keyboard.type("abcdefghijklmnopqrst", { delay: 40 })
  await page.waitForTimeout(300)
  await expect(frame.locator(`${ARTICLE} p`).first()).toHaveText("Article opening line.abcdefghijklmnopqrst")
  expect(await caretOffset(frame)).toBe("Article opening line.abcdefghijklmnopqrst".length)
  const inputs = await sent(page, "supatype:field-input")
  expect(inputs.length).toBeGreaterThan(1)
  expect(inputs.at(-1)?.field).toBe("article")
  expect(JSON.stringify(inputs.at(-1)?.value)).toContain("abcdefghijklmnopqrst")
})

test("typing in a block's rich text posts the block's path and sub-field", async ({ page }) => {
  const frame = await editing(page)
  await frame.locator(`${PROSE} p`).click()
  await page.keyboard.press("End")
  await page.keyboard.type("!")
  await expect(frame.locator(`${PROSE} p`)).toHaveText("Prose inside a block.!")
  await expect.poll(async () => (await sent(page, "supatype:field-input")).at(-1)).toMatchObject({ field: "body", path: [{ field: "body", index: 0 }], sub: "body" })
  expect(JSON.stringify((await sent(page, "supatype:field-input")).at(-1)?.value)).toContain("Prose inside a block.!")
})

test("typing in a block's plain text posts the block's path and sub-field", async ({ page }) => {
  const frame = await editing(page)
  const heading = frame.locator(".ks-hero h2")
  await expect(heading).toHaveAttribute("contenteditable", "plaintext-only")
  await heading.click()
  await page.keyboard.press("End")
  await page.keyboard.type(" XY")
  await expect.poll(async () => (await sent(page, "supatype:field-input")).at(-1)).toMatchObject({ field: "body", path: [{ field: "body", index: 1 }], sub: "heading", value: "Hero heading XY" })
})

/** The heading's own box and focus ring, and the boxes the overlay draws round things. */
async function outlines(frame: Frame): Promise<{ ring: string; field: number[]; drawn: number[][] }> {
  const box = (element: Element): number[] => {
    const { left, top, width, height } = element.getBoundingClientRect()
    return [left, top, width, height].map(Math.round)
  }
  const heading = frame.locator('[data-supatype-field="heading"]')
  return {
    ring: await heading.evaluate((element) => getComputedStyle(element).outlineStyle),
    field: await heading.evaluate(box),
    drawn: await frame.locator("[data-supatype-overlay] :is(.text, .outline)").evaluateAll((all) => all.map((element) => {
      const { left, top, width, height } = element.getBoundingClientRect()
      return [left, top, width, height].map(Math.round)
    })),
  }
}

test("a plain heading being typed in has one outline, which fits it as words are added", async ({ page }) => {
  const frame = await editing(page)
  await frame.locator('[data-supatype-field="heading"]').click()
  await page.keyboard.press("End")
  const before = await outlines(frame)
  expect(before.ring).toBe("none")
  expect(before.drawn).toEqual([before.field])
  await page.keyboard.type(" and then a great many more words, enough to wrap it onto further lines of the page")
  await expect.poll(async () => (await outlines(frame)).drawn[0]?.[3]).toBeGreaterThan(before.field[3] ?? 0)
  const after = await outlines(frame)
  expect(after.ring).toBe("none")
  expect(after.drawn).toEqual([after.field])
})

test("a hovered block's Add block buttons sit above and below it, never over it", async ({ page }) => {
  const frame = await editing(page)
  const hero = frame.locator("[data-supatype-block]", { has: frame.locator(".ks-hero") }).first()
  await hero.hover()
  const adds = frame.locator("[data-supatype-overlay] button.add")
  await expect(adds).toHaveCount(2)
  const [block, above, below] = await Promise.all([hero.boundingBox(), adds.first().boundingBox(), adds.last().boundingBox()])
  if (block === null || above === null || below === null) throw new Error("no boxes")
  expect(above.y + above.height).toBeLessThanOrEqual(block.y + 1)
  expect(below.y).toBeGreaterThanOrEqual(block.y + block.height - 1)
})

test("the end of the block list offers a line that adds a text block", async ({ page }) => {
  const frame = await editing(page)
  const blocks = frame.locator('[data-supatype-blocks="body"] > [data-supatype-block]')
  await expect(blocks).toHaveCount(2)
  const line = frame.getByRole("button", { name: "Type / to choose a block" })
  await expect(line).toHaveCount(0)
  const last = await blocks.last().boundingBox()
  if (last === null) throw new Error("no box")
  await page.mouse.move(last.x + 40, last.y + last.height + 8)
  await expect(line).toBeVisible()
  const [box, article] = await Promise.all([line.boundingBox(), frame.locator(ARTICLE).boundingBox()])
  if (box === null || article === null) throw new Error("no boxes")
  expect(box.y).toBeGreaterThanOrEqual(last.y + last.height - 1)
  expect(box.y + box.height).toBeLessThanOrEqual(article.y + 2)
  if (SHOT_DIR !== undefined) await page.screenshot({ path: `${SHOT_DIR}/page-end-line.png` })
  await line.click()
  await expect(blocks).toHaveCount(3)
  expect((await sent(page, "supatype:insert-at")).at(-1)).toMatchObject({ field: "body", at: [{ field: "body", index: 2 }], default: true })
  const added = blocks.last().locator("[data-supatype-richtext]")
  await expect(added).toBeFocused()
  await page.keyboard.type("Hello")
  await expect(added).toHaveText("Hello")
  await expect.poll(async () => (await sent(page, "supatype:field-input")).at(-1)).toMatchObject({ field: "body", path: [{ field: "body", index: 2 }], sub: "body" })
})

test("the change block type menu opens under its button on a solid panel", async ({ page }) => {
  const frame = await editing(page)
  await caretToEnd(page, frame)
  const kind = frame.locator(CHROME).getByRole("button", { name: /change block type/ })
  await kind.click()
  const menu = frame.locator(CHROME).getByRole("menu", { name: "Turn into" })
  await expect(menu).toBeVisible()
  expect(await menu.evaluate((element) => getComputedStyle(element).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)")
  const [button, panel] = await Promise.all([kind.boundingBox(), menu.boundingBox()])
  expect(panel?.y).toBeGreaterThanOrEqual((button?.y ?? 0) + (button?.height ?? 0))
  expect(Math.abs((panel?.x ?? 0) - (button?.x ?? 0))).toBeLessThan(16)
})

test("a menu opened from a block's rich text sits over the Add block buttons", async ({ page }) => {
  const frame = await editing(page)
  await frame.locator(`${PROSE} p`).click()
  await frame.locator(CHROME).getByRole("button", { name: /change block type/ }).click()
  const menu = frame.locator(CHROME).getByRole("menu", { name: "Turn into" })
  await expect(menu).toBeVisible()
  // The pointer back on the block brings its Add block buttons up while the menu stays open.
  const prose = await frame.locator(`${PROSE} p`).boundingBox()
  if (prose !== null) await page.mouse.move(prose.x + prose.width - 4, prose.y + prose.height / 2)
  const add = frame.locator("[data-supatype-overlay] button.add").last()
  await expect(add).toBeVisible()
  const [box, panel] = await Promise.all([add.boundingBox(), menu.boundingBox()])
  if (box === null || panel === null) throw new Error("no boxes")
  const x = Math.max(box.x, panel.x) + 4
  const y = Math.max(box.y, panel.y) + 4
  expect(x < Math.min(box.x + box.width, panel.x + panel.width) && y < Math.min(box.y + box.height, panel.y + panel.height)).toBe(true)
  expect(await frame.evaluate(([px, py]) => document.elementFromPoint(px ?? 0, py ?? 0)?.tagName.toLowerCase(), [x, y])).toBe(CHROME)
})

test("sending the live data again does not move the caret", async ({ page }) => {
  const frame = await editing(page)
  await frame.locator(`${ARTICLE} p`).first().click()
  await page.keyboard.press("Home")
  for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight")
  await sendLive(page)
  await sendLive(page)
  await page.waitForTimeout(300)
  expect(await caretOffset(frame)).toBe(5)
})

test("hovering a block shows chrome inside the shadow root", async ({ page }) => {
  const frame = await editing(page)
  await frame.locator(`${ARTICLE} p`).last().hover()
  await expect(frame.locator(`${CHROME} [data-su-hover-gutter]`)).toBeVisible()
  await expect(frame.locator(`${CHROME} [data-su-hover-outline]`)).toBeVisible()
  expect(await frame.evaluate(() => document.querySelector("[data-su-hover-gutter]"))).toBeNull()
  if (SHOT_DIR !== undefined) await page.screenshot({ path: `${SHOT_DIR}/page-rt-hover.png` })
})

test("Bold in the floating bar makes the selection bold", async ({ page }) => {
  const frame = await editing(page)
  await caretToEnd(page, frame)
  await page.keyboard.press("Shift+Home")
  await frame.locator(CHROME).getByRole("button", { name: /^Bold/ }).click()
  await expect(frame.locator(`${ARTICLE} p`).first().locator("strong")).toHaveText("Article opening line.")
  await expect.poll(async () => JSON.stringify((await sent(page, "supatype:field-input")).at(-1)?.value)).toContain('"format":1')
})

test("the callout is drawn by the site and clicking it selects it by its node step", async ({ page }) => {
  const frame = await editing(page)
  const callout = frame.locator(`${ARTICLE} aside.ks-callout`)
  await expect(callout).toHaveText("A callout the site draws")
  await callout.click()
  await expect.poll(async () => (await sent(page, "supatype:block-select")).at(-1)).toMatchObject({ field: "article", path: [{ field: "article", node: 1 }] })
})

test("the plus posts insert-at with a point", async ({ page }) => {
  const frame = await editing(page)
  await frame.locator(`${ARTICLE} p`).last().hover()
  await frame.locator(CHROME).getByRole("button", { name: "Add block after" }).click()
  await expect.poll(async () => (await sent(page, "supatype:insert-at")).length).toBe(1)
  const [message] = await sent(page, "supatype:insert-at")
  expect(message?.field).toBe("article")
  expect(typeof message?.x).toBe("number")
  expect(typeof message?.y).toBe("number")
})

test("a hostile paste runs nothing and leaves no script, image or script link", async ({ page }) => {
  const frame = await editing(page)
  await caretToEnd(page, frame)
  await frame.evaluate((selector) => {
    const data = new DataTransfer()
    data.setData("text/html", '<img src="x" onerror="window.pwned=1"><script>window.pwned=1</script><p onclick="window.pwned=1">pasted <a href="javascript:window.pwned=1">link</a></p><iframe srcdoc="<script>parent.pwned=1</script>"></iframe>')
    data.setData("text/plain", "pasted link")
    document.querySelector(selector)?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  }, ARTICLE)
  await expect(frame.locator(ARTICLE)).toContainText("pasted link")
  await page.waitForTimeout(300)
  expect(await frame.evaluate(() => window.pwned)).toBeUndefined()
  await expect(frame.locator(`${ARTICLE} :is(script, img, iframe, [onclick], a[href^="javascript"])`)).toHaveCount(0)
  expect(JSON.stringify((await sent(page, "supatype:field-input")).at(-1)?.value)).not.toContain("javascript:")
})

test("a sibling frame cannot turn editing off", async ({ page }) => {
  const frame = await editing(page)
  await page.evaluate(() => {
    const other = document.body.appendChild(document.createElement("iframe"))
    other.srcdoc = `<script>parent.frames[0].postMessage({ type: "supatype:edit", v: 1, on: false }, "*")</script>`
  })
  await page.waitForTimeout(500)
  await expect(frame.locator(ARTICLE)).toHaveAttribute("contenteditable", "true")
})

test("a framer that is not Studio is ignored", async ({ page }) => {
  await page.goto(UNTRUSTED)
  const frame = page.frames().find((f) => f.url().includes("/preview/"))
  if (frame === undefined) throw new Error("no page frame")
  await page.waitForLoadState("networkidle")
  await sendLive(page)
  await setEditing(page, true)
  await page.waitForTimeout(1000)
  await expect(frame.getByText("This page needs a preview link")).toBeVisible()
  await expect(frame.locator(CHROME)).toHaveCount(0)
  expect(await sent(page, "supatype:ready")).toEqual([])
})

test("edit off restores static content with the latest text", async ({ page }) => {
  const frame = await editing(page)
  await caretToEnd(page, frame)
  await page.keyboard.type(" Changed.")
  await expect.poll(async () => JSON.stringify((await sent(page, "supatype:field-input")).at(-1)?.value)).toContain("Changed.")
  await page.waitForTimeout(100)
  await setEditing(page, false)
  const article = frame.locator(ARTICLE)
  await expect(article).not.toHaveAttribute("contenteditable", /.*/)
  await expect(article).not.toHaveAttribute("data-supatype-editing", /.*/)
  await expect(frame.locator(CHROME)).toHaveCount(0)
  await expect(article.locator("p").first()).toHaveText("Article opening line. Changed.")
  await expect(article.locator("aside.ks-callout")).toHaveCount(1)
  await setEditing(page, true)
  await expect(article).toHaveAttribute("contenteditable", "true")
  await expect(article.locator("p").first()).toHaveText("Article opening line. Changed.")
})
