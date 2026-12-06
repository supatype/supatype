import { describe, expect, it } from "vitest"
import { MEASURES, describeViolations, validateRecord, violationFieldErrors } from "../src/record-checks/index.js"
import type { ModelFieldDetails, ModelFieldValidation } from "../src/model-details.js"

// Every bound here is one Postgres also holds as a CHECK, so the check can only change the message a
// person sees, never the outcome of a write. A rule with no database counterpart would refuse
// something the API accepts, which is the failure this module must not have.

const field = (over: Partial<ModelFieldDetails> & Pick<ModelFieldDetails, "name">): ModelFieldDetails => ({
  label: over.name,
  widget: "text",
  required: false,
  readOnly: false,
  localized: false,
  showInList: false,
  filterable: false,
  sortable: false,
  ...over,
})

describe("validateRecord", () => {
  it("reports a value over its declared maxLength", () => {
    const fields = [field({ name: "headline", validation: { maxLength: 10 } })]

    expect(validateRecord(fields, { headline: "x".repeat(11) })).toEqual([
      { field: "headline", label: "headline", message: "must be 10 characters or fewer (currently 11)" },
    ])
    expect(validateRecord(fields, { headline: "x".repeat(10) })).toEqual([])
  })

  it("says one character in the singular", () => {
    const fields = [field({ name: "code", validation: { maxLength: 1 } })]
    expect(validateRecord(fields, { code: "ab" })[0]?.message).toBe("must be 1 character or fewer (currently 2)")
  })

  it("treats a blank optional field as absent rather than too short", () => {
    const fields = [field({ name: "body", validation: { minLength: 20 } })]

    // "" reaches the API as NULL and a CHECK against NULL passes, so refusing it here would block a
    // save the database would have accepted.
    expect(validateRecord(fields, { body: "" })).toEqual([])
    expect(validateRecord(fields, { body: null })).toEqual([])
    expect(validateRecord(fields, { body: "too short" })[0]?.message).toBe("must be at least 20 characters (currently 9)")
  })

  it("reports numbers outside a declared range", () => {
    const fields = [field({ name: "rating", widget: "number", validation: { min: 1, max: 5 } })]

    expect(validateRecord(fields, { rating: 0 })[0]?.message).toBe("must be 1 or more")
    expect(validateRecord(fields, { rating: 6 })[0]?.message).toBe("must be 5 or less")
    expect(validateRecord(fields, { rating: 3 })).toEqual([])
  })

  it("checks every locale of a translated field", () => {
    const fields = [field({ name: "title", localized: true, validation: { maxLength: 5 } })]

    expect(validateRecord(fields, { title: { en: "short", fr: "beaucoup trop long" } })).toEqual([
      { field: "title", label: "title", locale: "fr", message: "must be 5 characters or fewer (currently 18)" },
    ])
    expect(validateRecord(fields, { title: { en: "short", fr: "court" } })).toEqual([])
  })

  it("ignores read-only fields and fields with no declared bounds", () => {
    const fields = [field({ name: "excerpt", readOnly: true, validation: { maxLength: 3 } }), field({ name: "note" })]

    expect(validateRecord(fields, { excerpt: "far too long", note: "x".repeat(999) })).toEqual([])
  })

  it("joins violations into one line", () => {
    const fields = [
      field({ name: "headline", label: "Headline", validation: { maxLength: 2 } }),
      field({ name: "rating", label: "Rating", widget: "number", validation: { max: 5 } }),
    ]

    expect(describeViolations(validateRecord(fields, { headline: "abc", rating: 9 }))).toBe(
      "Headline must be 2 characters or fewer (currently 3); Rating must be 5 or less",
    )
  })
})

describe("validateRecord: collections and rich text", () => {
  it("counts elements for an items bound, not characters", () => {
    const fields = [field({ name: "tags", validation: { maxItems: 3 } })]

    expect(validateRecord(fields, { tags: ["a", "b", "c", "d"] })[0]?.message).toBe("must have 3 items or fewer (currently 4)")
    expect(validateRecord(fields, { tags: ["a", "b", "c"] })).toEqual([])
  })

  it("treats an empty collection as breaching a minimum, unlike an empty string", () => {
    // Postgres agrees: jsonb_array_length('[]') >= 1 is false, while char_length(NULL) >= 1 is NULL.
    const fields = [field({ name: "sections", validation: { minItems: 1 } })]

    expect(validateRecord(fields, { sections: [] })[0]?.message).toBe("must have at least 1 item (currently 0)")
    expect(validateRecord(fields, { sections: [{ type: "hero" }] })).toEqual([])
  })

  it("measures rich text by its plain text, as the database helper does", () => {
    const fields = [field({ name: "body", widget: "richtext", validation: { maxLength: 5 } })]
    const doc = (text: string) => ({ root: { children: [{ type: "text", text }] } })

    expect(validateRecord(fields, { body: doc("hello") })).toEqual([])
    expect(validateRecord(fields, { body: doc("hello there") })[0]?.message).toBe("must be 5 characters or fewer (currently 11)")
  })

  it("never lets a length bound stand in for an item count", () => {
    const fields = [field({ name: "tags", validation: { maxLength: 1 } })]

    expect(validateRecord(fields, { tags: ["a", "b", "c"] })).toEqual([])
  })

  it("compares temporal bounds as dates, not as strings", () => {
    const fields = [field({ name: "day", widget: "date", validation: { min: "2026-01-01", max: "2026-12-31" } })]

    expect(validateRecord(fields, { day: "2026-06-01" })).toEqual([])
    expect(validateRecord(fields, { day: "2027-06-01" })[0]?.message).toBe("must be 2026-12-31 or less")
    expect(validateRecord(fields, { day: "2025-06-01" })[0]?.message).toBe("must be 2026-01-01 or more")
  })
})

describe("validateRecord: what a widget could not read", () => {
  const duration = [field({ name: "length", widget: "duration" })]
  const point = [field({ name: "where", widget: "geopoint" })]

  it("refuses typed text that is not a duration, and takes a stored one", () => {
    expect(validateRecord(duration, { length: "abc" })[0]?.message).toBe("must be a duration such as 1h 30m, 90m or 1:30:00")
    expect(validateRecord(duration, { length: { ms: 5400000 } })).toEqual([])
    expect(validateRecord(duration, { length: null })).toEqual([])
  })

  it("refuses a point outside the globe, and takes one inside it", () => {
    const hint = "must be a point with latitude between -90 and 90 and longitude between -180 and 180"
    expect(validateRecord(point, { where: "SRID=4326;POINT(0 95)" })[0]?.message).toBe(hint)
    expect(validateRecord(point, { where: "SRID=4326;POINT(0 51.5)" })).toEqual([])
    expect(validateRecord(point, { where: "nonsense" })[0]?.message).toBe(hint)
  })

  it("says why a half-typed point is refused", () => {
    expect(validateRecord(point, { where: { lat: "51", lng: "" } })[0]?.message).toBe("needs a valid point: enter a longitude too, or clear both")
    expect(validateRecord(point, { where: { lat: "", lng: "" } })).toEqual([])
    expect(validateRecord(point, { where: { lat: "51", lng: "0" } })).toEqual([])
  })

  it("reads a text field holding a point as a point field", () => {
    const text = [field({ name: "where", widget: "text" })]
    expect(validateRecord(text, { where: { lat: "95", lng: "0" } })).toHaveLength(1)
    expect(validateRecord(text, { where: "plain words" })).toEqual([])
  })
})

describe("describeViolations", () => {
  it("names the locale that breached", () => {
    const fields = [field({ name: "title", label: "Title", localized: true, validation: { maxLength: 5 } })]

    expect(describeViolations(validateRecord(fields, { title: { en: "short", de: "viel zu lang" } }))).toBe(
      "Title (de) must be 5 characters or fewer (currently 12)",
    )
  })

  it("leaves an untranslated field unqualified", () => {
    const fields = [field({ name: "slug", label: "Slug", validation: { maxLength: 3 } })]

    expect(describeViolations(validateRecord(fields, { slug: "abcd" }))).toBe("Slug must be 3 characters or fewer (currently 4)")
  })
})

describe("violationFieldErrors", () => {
  it("keys each message by the field it goes under, with the locale first when there is one", () => {
    const fields = [field({ name: "a", validation: { maxLength: 1 } }), field({ name: "t", localized: true, validation: { maxLength: 1 } })]
    const violations = validateRecord(fields, { a: "xx", t: { fr: "yy" } })
    expect(violationFieldErrors(fields, violations)).toEqual({
      a: "must be 1 character or fewer (currently 2)",
      t: "(fr) must be 1 character or fewer (currently 2)",
    })
  })

  it("leaves out a violation whose field is not in the list", () => {
    const fields = [field({ name: "a" })]
    expect(violationFieldErrors(fields, [{ field: "other", label: "", message: "x" }])).toEqual({})
  })
})

describe("MEASURES", () => {
  it("names every bound a field can declare", () => {
    const every: Record<keyof ModelFieldValidation, true> = { maxLength: true, minLength: true, maxItems: true, minItems: true, min: true, max: true }
    expect([...MEASURES].sort()).toEqual(Object.keys(every).sort())
  })

  it("is enforced: each measure refuses a value past it", () => {
    const breaches: Record<(typeof MEASURES)[number], unknown> = {
      maxLength: "xxx", minLength: "x", maxItems: ["a", "b"], minItems: ["a"], min: 0, max: 10,
    }
    const limits: Record<(typeof MEASURES)[number], number> = { maxLength: 2, minLength: 2, maxItems: 1, minItems: 2, min: 1, max: 5 }
    for (const measure of MEASURES) {
      const fields = [field({ name: "f", validation: { [measure]: limits[measure] } })]
      expect(validateRecord(fields, { f: breaches[measure] }), measure).toHaveLength(1)
    }
  })
})
