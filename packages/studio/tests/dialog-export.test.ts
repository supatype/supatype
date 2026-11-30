import { describe, expect, it } from "vitest"
import * as studio from "../src/index.js"

/**
 * The question dialog Studio's own views ask with is part of the package's surface, so a host app
 * (Supatype Cloud's Studio) asks its questions in the same overlay and card instead of its own markup.
 */
describe("the package's dialog primitive", () => {
  it("exports Dialog", () => {
    expect(typeof Reflect.get(studio, "Dialog")).toBe("function")
  })
})
