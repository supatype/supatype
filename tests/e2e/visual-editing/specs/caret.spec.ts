import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { expect, test, type Page } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, "../../../..")
const pnpm = resolve(root, "node_modules/.pnpm")
const requireFromVisualEditor = createRequire(resolve(root, "packages/visual-editor/package.json"))

function isEsbuild(loaded: unknown): loaded is typeof import("esbuild") {
  return typeof loaded === "object" && loaded !== null && "build" in loaded
}

/** Bundle the stub page with the real text module and real React 19, so the caret is tested against the real thing. */
async function bundle(): Promise<string> {
  const esbuild: unknown = requireFromVisualEditor("esbuild")
  if (!isEsbuild(esbuild)) throw new Error("esbuild did not load")
  const result = await esbuild.build({
    entryPoints: [resolve(here, "../page/caret-page.ts")],
    bundle: true,
    write: false,
    format: "iife",
    define: { "process.env.NODE_ENV": '"production"' },
    alias: {
      react: resolve(pnpm, "react@19.2.5/node_modules/react"),
      "react-dom": resolve(pnpm, "react-dom@19.2.5_react@19.2.5/node_modules/react-dom"),
    },
    nodePaths: [resolve(root, "packages/visual-editor/node_modules")],
  })
  return result.outputFiles[0]?.text ?? ""
}

async function open(page: Page): Promise<void> {
  const script = await bundle()
  await page.setContent(`<!doctype html><body><div id="root"></div></body>`)
  await page.addScriptTag({ content: script })
  await page.waitForSelector("#title")
}

/** How many characters sit before the caret in the heading, and whether it has focus. */
async function caret(page: Page): Promise<{ offset: number; length: number; focused: boolean }> {
  return page.evaluate(() => {
    const heading = document.getElementById("title")
    const selection = getSelection()
    if (heading === null || selection === null || selection.rangeCount === 0) return { offset: -1, length: 0, focused: false }
    const range = document.createRange()
    range.selectNodeContents(heading)
    range.setEnd(selection.anchorNode ?? heading, selection.anchorOffset)
    return { offset: range.toString().length, length: heading.textContent?.length ?? 0, focused: document.activeElement === heading }
  })
}

async function typeIntoEnd(page: Page, characters: string, delay: number): Promise<void> {
  await page.click("#title")
  await page.keyboard.press("End")
  await page.keyboard.type(characters, { delay })
  await page.waitForTimeout(200)
}

test("editable text is plaintext-only in Chromium and has no box at rest", async ({ page }) => {
  await open(page)
  await expect(page.locator("#title")).toHaveAttribute("contenteditable", "plaintext-only")
  expect(await page.locator("#title").evaluate((heading) => getComputedStyle(heading).outlineStyle)).toBe("none")
})

test("a focused field has no focus ring of the browser's while editing, and gets it back after", async ({ page }) => {
  await open(page)
  const ring = (): Promise<string> => page.locator("#title").evaluate((heading) => getComputedStyle(heading).outlineStyle)
  await page.click("#title")
  expect(await ring()).toBe("none")
  await page.evaluate(() => window.stop())
  // The page's own editable element again: the ring is the browser's once editing has stopped.
  await page.locator("#title").evaluate((heading) => { heading.blur(); heading.setAttribute("contenteditable", "true") })
  await page.click("#title")
  expect(await ring()).not.toBe("none")
})

test("typing 20 characters with the echo arriving keeps the caret at the end", async ({ page }) => {
  await open(page)
  await typeIntoEnd(page, "abcdefghijklmnopqrst", 30)
  const stub = await page.evaluate(() => window.stub)
  expect(stub.echoes).toBeGreaterThan(1)
  await expect(page.locator("#title")).toHaveText("Helloabcdefghijklmnopqrst")
  expect(await caret(page)).toEqual({ offset: 25, length: 25, focused: true })
})

test("an echo that lands between two keystrokes does not move the caret", async ({ page }) => {
  await open(page)
  await page.evaluate(() => { window.stub.echoDelay = 5 })
  await typeIntoEnd(page, "abcdefghijklmnopqrst", 60)
  await expect(page.locator("#title")).toHaveText("Helloabcdefghijklmnopqrst")
  expect((await caret(page)).offset).toBe(25)
})

test("the caret stays mid-text when typing in the middle with echoes arriving", async ({ page }) => {
  await open(page)
  await page.click("#title")
  await page.keyboard.press("Home")
  await page.keyboard.press("ArrowRight")
  await page.keyboard.type("1234567890", { delay: 40 })
  await page.waitForTimeout(200)
  await expect(page.locator("#title")).toHaveText("H1234567890ello")
  expect((await caret(page)).offset).toBe(11)
})

test("echoes that arrive long after newer typing do not erase characters", async ({ page }) => {
  await open(page)
  await page.evaluate(() => { window.stub.echoDelay = 250 })
  await typeIntoEnd(page, "abcdefghijklmno", 40)
  await page.waitForTimeout(500)
  await expect(page.locator("#title")).toHaveText("Helloabcdefghijklmno")
  expect(await caret(page)).toEqual({ offset: 20, length: 20, focused: true })
})
