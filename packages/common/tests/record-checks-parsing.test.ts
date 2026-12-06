import { describe, expect, it } from "vitest"
import {
  checkLatLng, decodeEwkbPoint, durationMsOf, formatDuration, formatGeoPoint, geoPointOf, inRange, isJsonObject, isLatLngDraft, parseDuration, toEwkt,
} from "../src/record-checks/index.js"

// What the inputs need to read and write durations and points, owned here so every framework shares one copy.

describe("durations", () => {
  it("reads units, colon forms and blank text", () => {
    expect(parseDuration("1h 30m")).toEqual({ ok: true, ms: 5_400_000 })
    expect(parseDuration("1:30")).toEqual({ ok: true, ms: 5_400_000 })
    expect(parseDuration("1.5s")).toEqual({ ok: true, ms: 1500 })
    expect(parseDuration("  ")).toEqual({ ok: true, ms: null })
  })

  it("refuses a bare number, a negative, a repeated unit and an unknown unit, saying why", () => {
    expect(parseDuration("90")).toEqual({ ok: false, message: "Add a unit to 90, for example 90m." })
    expect(parseDuration("-1h")).toEqual({ ok: false, message: "A duration cannot be negative." })
    expect(parseDuration("1h 2h")).toMatchObject({ ok: false })
    expect(parseDuration("3 fortnights")).toEqual({ ok: false, message: "\"fortnights\" is not a unit that can be used. Use d, h, m, s or ms." })
  })

  it("writes milliseconds back as units, largest first", () => {
    expect(formatDuration(0)).toBe("0s")
    expect(formatDuration(30 * 3_600_000)).toBe("1d 6h")
    expect(formatDuration(91_250)).toBe("1m 31s 250ms")
  })

  it("reads a stored duration, and nothing else", () => {
    expect(durationMsOf({ ms: 5 })).toBe(5)
    expect(durationMsOf({ ms: -1 })).toBeNull()
    expect(durationMsOf("1h")).toBeNull()
  })
})

describe("points", () => {
  const HEX = "0101000020E6100000000000000000F03F0000000000000040"

  it("decodes hex EWKB with longitude first, and reads EWKT", () => {
    expect(decodeEwkbPoint(HEX)).toEqual({ lat: 2, lng: 1 })
    expect(geoPointOf(HEX)).toEqual({ lat: 2, lng: 1 })
    expect(geoPointOf("SRID=4326;POINT(1 2)")).toEqual({ lat: 2, lng: 1 })
    expect(geoPointOf("POINT(1 2")).toBeNull()
    expect(decodeEwkbPoint("zz")).toBeNull()
  })

  it("writes EWKT with longitude first and a point as readable degrees", () => {
    expect(toEwkt({ lat: 2, lng: 1 })).toBe("SRID=4326;POINT(1 2)")
    expect(formatGeoPoint({ lat: 51.5072, lng: -0.1276 })).toBe("51.5072° N, 0.1276° W")
  })

  it("checks the two boxes and the range", () => {
    expect(checkLatLng("", "")).toEqual({ ok: true, point: null })
    expect(checkLatLng("91", "0")).toEqual({ ok: false, message: "Latitude must be between -90 and 90" })
    expect(checkLatLng("1", "2")).toEqual({ ok: true, point: { lat: 1, lng: 2 } })
    expect(inRange({ lat: 95, lng: 0 })).toBe(false)
    expect(isLatLngDraft({ lat: "1", lng: "2" })).toBe(true)
    expect(isLatLngDraft({ lat: 1, lng: 2 })).toBe(false)
  })
})

describe("the json guard", () => {
  it("is true for an object and false for null, an array and text", () => {
    expect([{}, null, [], "x"].map(isJsonObject)).toEqual([true, false, false, false])
  })
})
