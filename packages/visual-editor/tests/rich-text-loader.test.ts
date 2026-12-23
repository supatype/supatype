// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { attachRichText, richTextAddress } from "../src/rich-text-loader.js"
import { fakeContext } from "./rich-text-fixtures.js"

describe("richTextAddress", () => {
  it("is the caller's address when one is given", () => {
    expect(richTextAddress("https://cdn.example.com/rt.js", "https://site.test/bridge.js")).toBe("https://cdn.example.com/rt.js")
  })

  it("is rich-text.js next to the script tag's file", () => {
    expect(richTextAddress(undefined, "https://site.test/assets/bridge.js")).toBe("https://site.test/assets/rich-text.js")
  })

  it("is null for a bridge that came from npm, which imports the package entry", () => {
    expect(richTextAddress(undefined, null)).toBeNull()
    expect(richTextAddress(undefined, "")).toBeNull()
  })
})

describe("attachRichText", () => {
  const module = "data:text/javascript,globalThis.started=(globalThis.started??0)%2B1;export function startRichText(){return{stop(){globalThis.stopped=(globalThis.stopped??0)%2B1}}}"
  const count = (name: string): number => Number(Reflect.get(globalThis, name) ?? 0)
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

  it("downloads nothing until editing turns on, then starts once and stops when it turns off", async () => {
    const hook = attachRichText(fakeContext(), module)
    await settle()
    expect(count("started")).toBe(0)
    hook.setEditing(true)
    hook.setEditing(true)
    await settle()
    expect(count("started")).toBe(1)
    hook.setEditing(false)
    expect(count("stopped")).toBe(1)
  })

  it("stops a module that finishes loading after editing was turned off", async () => {
    const before = count("stopped")
    const hook = attachRichText(fakeContext(), module)
    hook.setEditing(true)
    hook.setEditing(false)
    await settle()
    expect(count("stopped")).toBe(before + 1)
  })
})
