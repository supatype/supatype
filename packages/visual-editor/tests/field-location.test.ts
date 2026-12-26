// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest"
import { fieldLocation } from "../src/field-location.js"
import { el, renderPage } from "./helpers.js"

beforeEach(() => {
  document.body.innerHTML = `
    <h1 data-supatype-field="title">Title</h1>
    <p data-supatype-field="">unnamed</p>
    <p>unmarked</p>
    <main data-supatype-blocks="sections">
      <section data-supatype-block="0">
        <h2 data-supatype-field="heading">Hello</h2>
        <ul data-supatype-blocks="items"><li data-supatype-block="1"><span data-supatype-field="label">x</span></li></ul>
      </section>
    </main>`
})

describe("fieldLocation", () => {
  it("is the field alone outside any block", () => {
    expect(fieldLocation(el("h1"))).toEqual({ field: "title" })
  })

  it("names the block's field and path, with the element's own name as sub, inside a block", () => {
    expect(fieldLocation(el("h2"))).toEqual({ field: "sections", path: [{ field: "sections", index: 0 }], sub: "heading" })
  })

  it("uses the innermost block, with the full nested path", () => {
    expect(fieldLocation(el("span"))).toEqual({
      field: "sections",
      path: [
        { field: "sections", index: 0 },
        { field: "items", index: 1 },
      ],
      sub: "label",
    })
  })

  it("is null for an element that is not marked, or has an empty name", () => {
    expect(fieldLocation(el("p[data-supatype-field='']"))).toBeNull()
    expect(fieldLocation(el("p:not([data-supatype-field])"))).toBeNull()
  })

  it("is null when the block's markers do not add up", () => {
    renderPage()
    document.body.insertAdjacentHTML("beforeend", `<div data-supatype-block="x"><b data-supatype-field="t">t</b></div>`)
    expect(fieldLocation(el("b"))).toBeNull()
  })
})
