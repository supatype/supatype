import { describe, expect, it } from "vitest"
import type { ModelFieldDetails } from "@supatype/common/model-details"
import { cellText } from "../../src/auto/lib/cell-text.js"
import { filterChoices } from "../../src/auto/table/filter-fields.js"
import { previewText } from "../../src/auto/lib/preview-text.js"
import { decodeEwkbPoint, durationMsOf, formatDuration, formatGeoPoint, geoPointOf } from "@supatype/common/record-checks"
import { isUuid, shortUuid } from "../../src/auto/lib/uuid.js"

/**
 * How a stored value reads in a list cell. The duration, point and key cases are Studio's own, so
 * a list cell here and a list cell there say the same words.
 */

function field(over: Partial<ModelFieldDetails> & Pick<ModelFieldDetails, "name">): ModelFieldDetails {
  return {
    label: over.name, widget: "text", required: false, readOnly: false, localized: false,
    showInList: true, filterable: false, sortable: false, ...over,
  }
}

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const ID = "0191f2a4-7c3e-7b10-9d2e-5a8c1e43f9a2"
const LONDON = { lat: 51.5072, lng: -0.1276 }
const LE_SRID = "0101000020E6100000DA1B7C613255C0BFFE43FAEDEBC04940"
const LE_PLAIN = "0101000000da1b7c613255c0bffe43faedebc04940"
const BE_SRID = "0020000001000010e6bfc05532617c1bda4049c0ebedfa43fe"
const BE_PLAIN = "0000000001bfc05532617c1bda4049c0ebedfa43fe"
const POLYGON = "0103000020E6100000010000000400000000000000000000000000000000000000000000000000F03F0000000000000000000000000000F03F000000000000F03F00000000000000000000000000000000"
const POINT_Z = "01010000A0E6100000000000000000F03F00000000000000400000000000000840"
const POINT_EMPTY = "0101000020E6100000000000000000F87F000000000000F87F"

describe("formatDuration", () => {
  it.each([
    [0, "0s"], [45_000, "45s"], [90 * MIN, "1h 30m"], [2 * HOUR, "2h"], [HOUR + 1_000, "1h 1s"],
    [90_250, "1m 30s 250ms"], [250, "250ms"], [DAY, "1d"], [DAY + 2 * HOUR + 3 * MIN + 4_000 + 5, "1d 2h 3m 4s 5ms"],
    [30 * HOUR, "1d 6h"],
  ])("%d ms as %j", (ms, text) => {
    expect(formatDuration(ms)).toBe(text)
  })

  it("reads the stored shape", () => {
    expect(durationMsOf({ ms: 2_700_000 })).toBe(2_700_000)
  })

  it.each([[null], [undefined], ["45m"], [{ ms: "45" }], [{ ms: -1 }], [{ ms: Number.NaN }], [{ seconds: 3 }], [[1]], [45]])(
    "has no duration in %j",
    (value) => {
      expect(durationMsOf(value)).toBeNull()
    },
  )
})

describe("geo points", () => {
  it.each([["little endian with SRID", LE_SRID], ["little endian without SRID", LE_PLAIN], ["big endian with SRID", BE_SRID], ["big endian without SRID", BE_PLAIN]])(
    "reads %s",
    (_, hex) => {
      expect(decodeEwkbPoint(hex)).toEqual(LONDON)
    },
  )

  it.each([
    ["a polygon", POLYGON], ["a point with a Z coordinate", POINT_Z], ["an empty point", POINT_EMPTY],
    ["a truncated point", LE_SRID.slice(0, 40)], ["a point with trailing bytes", `${LE_SRID}00`],
    ["an odd number of digits", LE_SRID.slice(1)], ["text that is not hex", "SRID=4326;POINT(-0.1276 51.5072)"],
    ["an empty string", ""], ["a point in another SRID", LE_SRID.replace("E6100000", "110F0000")],
  ])("refuses %s", (_, hex) => {
    expect(decodeEwkbPoint(hex)).toBeNull()
  })

  it("reads hex EWKB and the EWKT a form writes", () => {
    expect(geoPointOf(LE_SRID)).toEqual(LONDON)
    expect(geoPointOf("SRID=4326;POINT(-0.1276 51.5072)")).toEqual(LONDON)
    expect(geoPointOf("srid=4326; point ( 151.2093  -33.8688 )")).toEqual({ lat: -33.8688, lng: 151.2093 })
  })

  it.each([[null], [undefined], [42], [{ lat: 1, lng: 2 }], ["SRID=3857;POINT(1 2)"], ["POINT(1)"], ["POINT(a b)"], [POLYGON]])(
    "has no point in %j",
    (value) => {
      expect(geoPointOf(value)).toBeNull()
    },
  )

  it("names the hemispheres, so latitude and longitude cannot be read the wrong way round", () => {
    expect(formatGeoPoint(LONDON)).toBe("51.5072° N, 0.1276° W")
    expect(formatGeoPoint({ lat: -33.8688, lng: 151.2093 })).toBe("33.8688° S, 151.2093° E")
    expect(formatGeoPoint({ lat: 0, lng: 0 })).toBe("0° N, 0° E")
    expect(formatGeoPoint({ lat: 12.3456789, lng: 1 })).toBe("12.345679° N, 1° E")
  })
})

describe("isUuid and shortUuid", () => {
  it("knows a UUID in either case and nothing else", () => {
    expect(isUuid(ID)).toBe(true)
    expect(isUuid(ID.toUpperCase())).toBe(true)
    expect(isUuid(`${ID} `)).toBe(false)
    expect(isUuid("p1")).toBe(false)
    expect(isUuid(42)).toBe(false)
  })

  it("keeps the last five characters behind an ellipsis", () => {
    expect(shortUuid(ID)).toBe("…3f9a2")
  })
})

describe("cellText", () => {
  it("shows a dash, quietly, for no value", () => {
    expect(cellText(field({ name: "a" }), null)).toEqual({ text: "-", tone: "muted" })
    expect(cellText(field({ name: "a" }), undefined)).toEqual({ text: "-", tone: "muted" })
  })

  it("reads a duration and a point as their forms do", () => {
    expect(cellText(field({ name: "length", widget: "duration" }), { ms: 5_400_000 }).text).toBe("1h 30m")
    expect(cellText(field({ name: "venue", widget: "geopoint" }), LE_SRID).text).toBe("51.5072° N, 0.1276° W")
  })

  it("does not make a duration of a value that is not one", () => {
    expect(cellText(field({ name: "length", widget: "duration" }), "not stored as ms").text).toBe("not stored as ms")
  })

  it("reads a point in a column an older engine called text, told apart by its value", () => {
    const old = field({ name: "venue", widget: "text" })
    expect(cellText(old, LE_SRID).text).toBe("51.5072° N, 0.1276° W")
    expect(cellText(old, "deadbeef").text).toBe("deadbeef")
  })

  it("shortens a key and keeps the whole value for a hover", () => {
    expect(cellText(field({ name: "owner", widget: "relation" }), ID)).toEqual({ text: "…3f9a2", title: ID, tone: "default" })
  })

  it("says yes and no for a boolean, including false", () => {
    expect(cellText(field({ name: "ok", widget: "boolean" }), true).text).toBe("Yes")
    expect(cellText(field({ name: "ok", widget: "boolean" }), false).text).toBe("No")
  })

  it("marks a stored image, and names a stored file by its file name, not as an image", () => {
    expect(cellText(field({ name: "cover", widget: "image" }), { path: "a/b.png" })).toEqual({ text: "[Image]", tone: "accent" })
    expect(cellText(field({ name: "doc", widget: "file" }), { path: "reports/q3/summary.pdf" })).toEqual({ text: "summary.pdf", tone: "accent", title: "reports/q3/summary.pdf" })
  })

  it("writes a date as the reader's locale does, quietly, and a date and time with the time", () => {
    const stored = "2026-03-04T15:45:00Z"
    expect(cellText(field({ name: "on", widget: "date" }), stored)).toEqual({ text: new Date(stored).toLocaleDateString(), tone: "muted" })
    const withTime = cellText(field({ name: "at", widget: "datetime" }), stored)
    expect(withTime).toEqual({ text: new Date(stored).toLocaleString(), tone: "muted" })
    expect(withTime.text).not.toBe(new Date(stored).toLocaleDateString())
  })

  it("leaves a date that is not one as it was stored", () => {
    expect(cellText(field({ name: "at", widget: "datetime" }), "next tuesday").text).toBe("next tuesday")
  })

  it("shows the words of rich text, a paragraph after a space", () => {
    const doc = { root: { type: "root", children: [
      { type: "paragraph", children: [{ type: "text", text: "Hello" }] },
      { type: "paragraph", children: [{ type: "text", text: "world" }] },
    ] } }
    expect(cellText(field({ name: "body", widget: "richtext" }), doc).text).toBe("Hello world")
  })

  it("writes an object as JSON and cuts long text at 100 characters", () => {
    expect(cellText(field({ name: "meta", widget: "json" }), { a: 1 }).text).toBe('{"a":1}')
    expect(cellText(field({ name: "body" }), "x".repeat(150)).text).toBe(`${"x".repeat(99)}…`)
    expect(cellText(field({ name: "n", widget: "number" }), 0).text).toBe("0")
  })
})

describe("a list cell next to the relation preview", () => {
  const same = field({ name: "any" })

  it.each([["a string", "hello"], ["a number", 42], ["zero", 0], ["a plain object", { a: 1 }]])(
    "reads %s the same words as the preview",
    (_, value) => {
      expect(cellText(same, value).text).toBe(previewText(same, value))
    },
  )

  it("reads a boolean field the same: Yes and No", () => {
    const flag = field({ name: "ok", widget: "boolean" })
    expect(cellText(flag, true).text).toBe(previewText(flag, true))
    expect(cellText(flag, false).text).toBe(previewText(flag, false))
  })

  it("differs where a cell and a preview have different jobs, so one does not build on the other", () => {
    const rich = field({ name: "body", widget: "richtext" })
    const doc = { root: { type: "root", children: [{ type: "paragraph", children: [{ type: "text", text: "Hello" }] }] } }
    expect(previewText(rich, doc)).toBe("Hello")
    expect(cellText(rich, doc).text).toBe("Hello")
    expect(previewText(same, ["a", "b"])).toBe("a, b")
    expect(cellText(same, ["a", "b"]).text).toBe('["a","b"]')
    expect(previewText(same, { url: "https://x.test/a.png" })).toBe("https://x.test/a.png")
    expect(cellText(same, { url: "https://x.test/a.png" }).text).toBe('{"url":"https://x.test/a.png"}')
    expect(previewText(same, null)).toBe("")
    expect(cellText(same, null).text).toBe("-")
    expect(previewText(same, true)).toBe("Yes")
    expect(cellText(same, true).text).toBe("true")
  })
})

describe("a saved choice in a list", () => {
  const status = field({ name: "status", widget: "select", options: { values: ["in_progress", "iOS"] } })

  it("reads in a cell as it reads in the dropdown of the form, with the saved value untouched", () => {
    expect(cellText(status, "in_progress").text).toBe("In progress")
    expect(cellText(status, "iOS").text).toBe("iOS")
  })

  it("reads the same in the filter, which still filters by the saved value", () => {
    expect(filterChoices(status)).toEqual([{ value: "in_progress", label: "In progress" }, { value: "iOS", label: "iOS" }])
  })
})
