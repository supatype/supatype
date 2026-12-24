// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { planOverlay, type OverlayPlan, type OverlayView } from "../src/overlay-plan.js"
import { el, renderPage } from "./helpers.js"

/** Hovering shows one outline only: the innermost block or field, never a field and its block together. */

const NOTHING: OverlayView = { selected: null, hovered: null, hoveredText: null, focusedText: null, quiet: false, pointed: null }

const outlines = (plan: OverlayPlan): number => plan.outlines.length + plan.texts.length
const block = (): Element => el('section[data-supatype-block="1"]')
const other = (): Element => el('section[data-supatype-block="2"]')
const field = (): Element => el("#field")

beforeEach(() => {
  renderPage()
  block().innerHTML = `<h2 id="field" data-supatype-field="heading">two</h2>`
})
afterEach(() => { document.body.replaceChildren() })

describe("one outline", () => {
  it("outlines a hovered field and not the block around it", () => {
    const plan = planOverlay({ ...NOTHING, hovered: block(), hoveredText: field() })
    expect(plan.outlines).toHaveLength(0)
    expect(plan.texts).toEqual([expect.objectContaining({ focused: false })])
  })

  it("outlines a focused field and not the selected block around it", () => {
    const plan = planOverlay({ ...NOTHING, selected: block(), focusedText: field() })
    expect(outlines(plan)).toBe(1)
    expect(plan.texts).toEqual([expect.objectContaining({ focused: true })])
  })

  it("keeps the focused field's outline while the pointer rests on its block", () => {
    const plan = planOverlay({ ...NOTHING, selected: block(), hovered: block(), focusedText: field() })
    expect(plan.outlines).toHaveLength(0)
    expect(plan.texts).toHaveLength(1)
  })

  it("outlines only the hovered block while another is selected", () => {
    const plan = planOverlay({ ...NOTHING, selected: block(), hovered: other() })
    expect(plan.outlines).toEqual([expect.objectContaining({ selected: false })])
    expect(plan.texts).toHaveLength(0)
  })

  it("marks the hovered block as selected when it is the selected one", () => {
    const plan = planOverlay({ ...NOTHING, selected: block(), hovered: block() })
    expect(plan.outlines).toEqual([expect.objectContaining({ selected: true })])
  })

  it("draws no outline while rich text is hovered or typed in, which draws its own", () => {
    expect(outlines(planOverlay({ ...NOTHING, selected: block(), quiet: true }))).toBe(0)
  })

  it("draws nothing at rest", () => {
    expect(outlines(planOverlay(NOTHING))).toBe(0)
  })
})
