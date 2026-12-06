// A class the caller passes wins over a built-in class that sets the same property.
import { test } from "node:test"
import assert from "node:assert/strict"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { createElement } from "react"
import { renderToString } from "react-dom/server"

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const ui = await import(pathToFileURL(join(pkgDir, "dist/index.js")).href)
const { tk } = await import(pathToFileURL(join(pkgDir, "dist/tokens.js")).href)

/** The class tokens of the first element in the markup of `name` rendered with `props`. */
function classes(name, props, ...children) {
  assert.ok(ui[name], `${name} is not exported from @supatype/ui`)
  const html = renderToString(createElement(ui[name], props, ...children))
  const match = html.match(/class="([^"]*)"/g)
  assert.ok(match, "no class attribute in " + html)
  return match.map((m) => m.slice(7, -1).split(/\s+/))
}

/** Every class token of `name`'s markup that is the last one on the element carrying `needle`. */
function onElementWith(name, props, needle, ...children) {
  const found = classes(name, props, ...children).find((list) => list.includes(needle))
  assert.ok(found, `no element carries ${needle}`)
  return found
}

test("IconButton: h-6 w-6 from the caller replaces the built-in h-7 w-7", () => {
  const list = onElementWith("IconButton", { label: "x", className: "h-6 w-6" }, "h-6")
  assert.ok(list.includes("w-6"))
  assert.ok(!list.includes("h-7") && !list.includes("w-7"), list.join(" "))
})

test("Input: px-2 from the caller replaces the built-in px-3 on the control", () => {
  const list = onElementWith("Input", { className: "px-2" }, "px-2")
  assert.ok(!list.includes("px-3"), list.join(" "))
})

test("Card: rounded-lg from the caller replaces the built-in rounded-xl", () => {
  const list = onElementWith("Card", { className: "rounded-lg" }, "rounded-lg", "x")
  assert.ok(!list.includes("rounded-xl"), list.join(" "))
})

test("Button: a caller's bg-red-500 replaces the variant's background, and unrelated classes stay", () => {
  const list = onElementWith("Button", { variant: "primary", className: "bg-red-500" }, "bg-red-500", "x")
  assert.deepEqual(list.filter((c) => c.startsWith("bg-")), ["bg-red-500"])
  assert.ok(list.includes("rounded-lg"))
})

test("Table parts and Skeleton merge a caller's class too", () => {
  assert.ok(!onElementWith("Td", { className: "px-6" }, "px-6", "x").includes("px-3"))
  assert.ok(!onElementWith("Skeleton", { className: "rounded-full" }, "rounded-full").includes("rounded-md"))
})

test("the package exports the merge helper the parts use", () => {
  assert.equal(typeof ui.cn, "function")
  assert.equal(ui.cn("px-3", "px-2"), "px-2")
})

test("no file under src joins classes with clsx directly: cn is the one way", async () => {
  const { readdirSync, readFileSync } = await import("node:fs")
  const src = join(pkgDir, "src")
  const users = readdirSync(src).filter((f) => f !== "cn.ts" && /from\s+["']clsx["']/.test(readFileSync(join(src, f), "utf8")))
  assert.deepEqual(users, [])
})

/** The light class of a token constant: the one a caller's plain class replaces. */
const light = (constant) => constant.split(" ")[0]

test("token colour classes merge: a caller's colour replaces the token's, and a size or width is left alone", () => {
  const td = onElementWith("Td", { className: "text-red-500" }, "text-red-500", "x")
  assert.ok(!td.includes(light(tk.textForeground)), td.join(" "))
  const sized = onElementWith("Td", { className: "text-xs" }, "text-xs", "x")
  assert.ok(sized.includes(light(tk.textForeground)), sized.join(" "))
  const input = onElementWith("Input", { className: "border-red-500" }, "border-red-500")
  assert.ok(!input.includes(light(tk.borderInput)), input.join(" "))
  assert.ok(input.includes("border"), input.join(" "))
})

test("token colour classes merge under a variant: a caller's hover:bg replaces the token's hover fill", () => {
  const list = onElementWith("Button", { variant: "primary", className: "hover:bg-red-700" }, "hover:bg-red-700", "x")
  assert.ok(!list.includes(light(tk.hoverBgPrimaryHover)), list.join(" "))
  assert.ok(list.includes(light(tk.bgPrimary)), list.join(" "))
})
