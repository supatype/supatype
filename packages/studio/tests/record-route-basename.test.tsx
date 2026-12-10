// @vitest-environment jsdom
import React from "react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { describe, expect, it } from "vitest"
import { recordIdOf, recordRouteOf } from "../src/lib/record-key.js"
import { isolateEachTest, mount, testModel } from "./support.js"

/** Studio runs under a basename (`/studio`); the router's pathname has it removed, so the segments do not shift. */

const MODEL = testModel({ name: "Membership", primaryKey: "org", primaryKeyColumns: ["org", "seat"] })
let seen: ReturnType<typeof recordRouteOf> = undefined

function Probe(): null {
  seen = recordRouteOf(MODEL, useLocation().pathname)
  return null
}

isolateEachTest()

describe("reading a record's URL under Studio's basename", () => {
  it("finds the same record with or without /studio", async () => {
    const expected = { id: recordIdOf(MODEL, { org: "acme", seat: "3" }), versions: false }
    for (const [basename, entry] of [["/studio", "/studio/models/Membership/acme/3"], ["/", "/models/Membership/acme/3"]] as const) {
      seen = undefined
      await mount(<MemoryRouter basename={basename} initialEntries={[entry]}><Probe /></MemoryRouter>)
      expect(seen).toEqual(expected)
    }
  })
})
