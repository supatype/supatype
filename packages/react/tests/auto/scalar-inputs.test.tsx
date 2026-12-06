// @vitest-environment jsdom
import React from "react"
import { beforeAll, describe, expect, it } from "vitest"
import { DateInput } from "../../src/auto/inputs/DateInput.js"
import { InputForWidget } from "../../src/auto/inputs/FieldInput.js"
import { DurationInput } from "../../src/auto/inputs/DurationInput.js"
import { GeoPointInput } from "../../src/auto/inputs/GeoPointInput.js"
import { fromLocalInput, toLocalInput } from "../../src/auto/lib/local-datetime.js"
import { act, elementOf, inputProps, isolateEachTest, redraw, showInput, testField, type } from "./support.js"

/**
 * Dates in a browser outside UTC, and the duration and point inputs: what is shown for a stored
 * value, what a typed one is saved as, and what is refused and said.
 */

isolateEachTest()

beforeAll(() => {
  // October 2026 in London is BST, one hour ahead of UTC.
  process.env["TZ"] = "Europe/London"
})

describe("a date-time input and a timestamptz value", () => {
  const STARTS = testField({ name: "starts_at", widget: "datetime" })

  it("shows the editor's local time", async () => {
    const { container } = await showInput(<DateInput {...inputProps(STARTS, "2026-10-15T13:00:00+00:00")} />)
    expect(elementOf(container, "input", HTMLInputElement).value).toBe("2026-10-15T14:00")
  })

  it("saves the typed local time as the instant it means", async () => {
    const p = inputProps(STARTS, "2026-10-15T13:00:00+00:00")
    const { container } = await showInput(<DateInput {...p} />)
    await type(elementOf(container, "input", HTMLInputElement), "2026-10-15T14:30")
    const saved: unknown = p.onChange.mock.calls[0]?.[0]
    expect(saved).toBe("2026-10-15T14:30:00+01:00")
    expect(new Date(String(saved)).toISOString()).toBe("2026-10-15T13:30:00.000Z")
  })

  it("does not move a value that is shown and saved back unchanged", () => {
    const saved = fromLocalInput(toLocalInput("2026-10-15T13:00:00+00:00"))
    expect(new Date(String(saved)).toISOString()).toBe("2026-10-15T13:00:00.000Z")
  })

  it("shows and saves the wall time of a timestamp without a zone as stored", async () => {
    const p = inputProps(STARTS, "2026-10-15T13:00:00")
    const { container } = await showInput(<DateInput {...p} />)
    const input = elementOf(container, "input", HTMLInputElement)
    expect(input.value).toBe("2026-10-15T13:00")
    await type(input, "2026-10-15T13:15")
    expect(p.onChange.mock.calls[0]?.[0]).toBe("2026-10-15T13:15:00+01:00")
  })
})

describe("date inputs, editable and read only", () => {
  it.each(["date", "datetime"] as const)("draw a %s as the same input, the read-only one marked", async (widget) => {
    const config = testField({ name: "created_at", widget })
    const editable = await showInput(<DateInput {...inputProps(config, "2026-10-15T15:49:00Z")} />)
    const locked = await showInput(<DateInput {...inputProps(config, "2026-10-15T15:49:00Z", { readOnly: true })} />)
    const a = elementOf(editable.container, "input", HTMLInputElement)
    const b = elementOf(locked.container, "input", HTMLInputElement)
    expect(a.type).toBe(b.type)
    expect(a.readOnly).toBe(false)
    expect(b.readOnly).toBe(true)
  })
})

const LENGTH = testField({ name: "length", label: "Length", widget: "duration" })
const VENUE = testField({ name: "venue", label: "Venue", widget: "geopoint" })
/** Real PostGIS output for SRID=4326;POINT(-0.1276 51.5072). */
const LONDON_HEX = "0101000020E6100000DA1B7C613255C0BFFE43FAEDEBC04940"

const input = (root: ParentNode, selector: string): HTMLInputElement => elementOf(root, selector, HTMLInputElement)
const alertText = (root: ParentNode): string | null => root.querySelector("[role=alert]")?.textContent ?? null

async function blur(el: HTMLInputElement): Promise<void> {
  await act(() => { el.dispatchEvent(new FocusEvent("focusout", { bubbles: true })) })
}

describe("a duration input", () => {
  it("shows the stored value as 1h 30m, not [object Object]", async () => {
    const { container } = await showInput(<DurationInput {...inputProps(LENGTH, { ms: 5_400_000 })} />)
    expect(input(container, "#field-length").value).toBe("1h 30m")
  })

  it("stores what is typed as { ms } and shows it back normalised on blur", async () => {
    const p = inputProps(LENGTH, { ms: 2_700_000 })
    const view = await showInput(<DurationInput {...p} />)
    await type(input(view.container, "#field-length"), "90m")
    expect(p.onChange).toHaveBeenLastCalledWith({ ms: 5_400_000 })
    await redraw(view, <DurationInput {...p} value={p.onChange.mock.lastCall?.[0]} />)
    expect(input(view.container, "#field-length").value).toBe("90m")
    await blur(input(view.container, "#field-length"))
    expect(input(view.container, "#field-length").value).toBe("1h 30m")
  })

  it("refuses text it cannot read, inline, and hands the text on so a save is refused too", async () => {
    const p = inputProps(LENGTH, { ms: 2_700_000 })
    const { container } = await showInput(<DurationInput {...p} />)
    await type(input(container, "#field-length"), "about an hour")
    expect(alertText(container)).toMatch(/Could not read "about an hour"/)
    expect(input(container, "#field-length").getAttribute("aria-invalid")).toBe("true")
    expect(p.onChange).toHaveBeenLastCalledWith("about an hour")
  })

  it("names a unit it does not know in the words the record checks use, with no product named", async () => {
    const { container } = await showInput(<DurationInput {...inputProps(LENGTH, null)} />)
    await type(input(container, "#field-length"), "3 fortnights")
    expect(alertText(container)).toBe('"fortnights" is not a unit that can be used. Use d, h, m, s or ms.')
  })

  it("clears to null", async () => {
    const p = inputProps(LENGTH, { ms: 2_700_000 })
    const { container } = await showInput(<DurationInput {...p} />)
    await type(input(container, "#field-length"), "")
    expect(p.onChange).toHaveBeenLastCalledWith(null)
    expect(alertText(container)).toBeNull()
  })

  it("follows a value that changes from outside, such as a record loading", async () => {
    const p = inputProps(LENGTH, null)
    const view = await showInput(<DurationInput {...p} />)
    await redraw(view, <DurationInput {...p} value={{ ms: 45_000 }} />)
    expect(input(view.container, "#field-length").value).toBe("45s")
  })
})

describe("a point input", () => {
  it("decodes the stored hex into latitude and longitude", async () => {
    const { container } = await showInput(<GeoPointInput {...inputProps(VENUE, LONDON_HEX)} />)
    expect(input(container, "#field-venue").value).toBe("51.5072")
    expect(input(container, "#field-venue-lng").value).toBe("-0.1276")
    expect(container.textContent).toContain("51.5072° N, 0.1276° W")
  })

  it("writes a valid edit as EWKT, longitude first", async () => {
    const p = inputProps(VENUE, LONDON_HEX)
    const { container } = await showInput(<GeoPointInput {...p} />)
    await type(input(container, "#field-venue"), "52.2")
    expect(p.onChange).toHaveBeenLastCalledWith("SRID=4326;POINT(-0.1276 52.2)")
  })

  it("refuses a latitude out of range instead of letting PostGIS wrap it", async () => {
    const p = inputProps(VENUE, LONDON_HEX)
    const { container } = await showInput(<GeoPointInput {...p} />)
    await type(input(container, "#field-venue"), "95")
    expect(alertText(container)).toBe("Latitude must be between -90 and 90")
    expect(p.onChange).toHaveBeenLastCalledWith({ lat: "95", lng: "-0.1276" })
  })

  it("refuses a longitude out of range", async () => {
    const { container } = await showInput(<GeoPointInput {...inputProps(VENUE, LONDON_HEX)} />)
    await type(input(container, "#field-venue-lng"), "-181")
    expect(alertText(container)).toBe("Longitude must be between -180 and 180")
  })

  it("asks for both when one box is empty, and clears to null when both are", async () => {
    const p = inputProps(VENUE, LONDON_HEX)
    const { container } = await showInput(<GeoPointInput {...p} />)
    await type(input(container, "#field-venue-lng"), "")
    expect(alertText(container)).toBe("Enter a longitude too, or clear both")
    await type(input(container, "#field-venue"), "")
    expect(p.onChange).toHaveBeenLastCalledWith(null)
    expect(alertText(container)).toBeNull()
  })

  it("starts empty for an optional field with no point", async () => {
    const p = inputProps(VENUE, null)
    const { container } = await showInput(<GeoPointInput {...p} />)
    expect(input(container, "#field-venue").value).toBe("")
    await type(input(container, "#field-venue"), "40.7128")
    await type(input(container, "#field-venue-lng"), "-74.006")
    expect(p.onChange).toHaveBeenLastCalledWith("SRID=4326;POINT(-74.006 40.7128)")
  })

  it("is read-only when the field is", async () => {
    const { container } = await showInput(<GeoPointInput {...inputProps(VENUE, LONDON_HEX, { readOnly: true })} />)
    expect(input(container, "#field-venue").readOnly).toBe(true)
    expect(input(container, "#field-venue-lng").readOnly).toBe(true)
  })
})

describe("a text field", () => {
  it("leaves a point's hex alone: only the geopoint widget reads it as a point", async () => {
    const { container } = await showInput(<InputForWidget {...inputProps(testField({ name: "venue", widget: "text" }), LONDON_HEX)} />)
    expect(input(container, "#field-venue").value).toBe(LONDON_HEX)
  })
})
