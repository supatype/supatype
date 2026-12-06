import { describe, expect, it } from "vitest"
import { pluralize, singularize } from "../src/index.js"

/** Model labels for types named in either number: a type named `Places` needs a singular label too. */

const CASES: ReadonlyArray<readonly [singular: string, plural: string]> = [
  ["Child", "Children"],
  ["Place", "Places"],
  ["Institution", "Institutions"],
  ["Child Education Experience", "Child Education Experiences"],
  ["Some multiple named item", "Some multiple named items"],
  ["Post", "Posts"],
  ["Status", "Statuses"],
  ["Category", "Categories"],
  ["Address", "Addresses"],
  ["House", "Houses"],
  ["Blog Person", "Blog People"],
  ["Page Cache", "Page Caches"],
  ["Site Data", "Site Data"],
  ["Feedback", "Feedback"],
  ["Customer Feedback", "Customer Feedback"],
]

describe("inflect", () => {
  it.each(CASES)("%s and %s inflect in both directions", (singular, plural) => {
    expect(pluralize(singular)).toBe(plural)
    expect(singularize(plural)).toBe(singular)
  })

  it.each(CASES)("%s and %s are left alone when already in the number asked for", (singular, plural) => {
    expect(pluralize(plural)).toBe(plural)
    expect(singularize(singular)).toBe(singular)
  })
})
