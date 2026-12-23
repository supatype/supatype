// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from "vitest"
import { defineElements } from "../src/elements.js"
import { blockLocation } from "../src/markers.js"
import { el } from "./helpers.js"

beforeAll(() => {
  defineElements()
  defineElements()
})

describe("custom elements", () => {
  it("set the same data attributes a page would write by hand", () => {
    document.body.innerHTML = `
      <supatype-blocks field="sections">
        <supatype-block index="0" type="Hero"><supatype-field field="title">T</supatype-field></supatype-block>
      </supatype-blocks>`
    expect(el("supatype-blocks").getAttribute("data-supatype-blocks")).toBe("sections")
    expect(el("supatype-block").getAttribute("data-supatype-block")).toBe("0")
    expect(el("supatype-block").getAttribute("data-supatype-block-type")).toBe("Hero")
    expect(el("supatype-field").getAttribute("data-supatype-field")).toBe("title")
  })

  it("take no box of their own", () => {
    document.body.innerHTML = '<supatype-block index="1"></supatype-block>'
    const block = el("supatype-block")
    expect(block instanceof HTMLElement ? block.style.display : null).toBe("contents")
  })

  it("resolve to the same location as the attributes", () => {
    document.body.innerHTML = '<supatype-blocks field="sections"><supatype-block index="3"></supatype-block></supatype-blocks>'
    expect(blockLocation(el("supatype-block"))).toEqual({ field: "sections", path: [{ field: "sections", index: 3 }] })
  })

  it("follow a changed attribute and drop the data attribute when it is removed", () => {
    document.body.innerHTML = '<supatype-block index="1"></supatype-block>'
    const block = el("supatype-block")
    block.setAttribute("index", "4")
    expect(block.getAttribute("data-supatype-block")).toBe("4")
    block.removeAttribute("index")
    expect(block.hasAttribute("data-supatype-block")).toBe(false)
  })
})
