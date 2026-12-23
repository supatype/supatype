import { describe, expect, it } from "vitest"
import {
  BRIDGE_VERSION,
  blockAddMessage,
  blockDeleteMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  blockPathOf,
  blockSelectMessage,
  editMessage,
  fieldFocusMessage,
  lastIndex,
  livePreviewMessage,
  localeMessage,
  parseBridgeMessage,
  pathKey,
  previewMessageOf,
  readyMessage,
  selectMessage,
} from "../src/bindings.js"

// One definition of every message Studio and a framed page exchange. A constructor's output must
// parse back to itself, and anything that is not a well-formed message must parse to null.

const everyMessage = [
  livePreviewMessage("Post", { title: "Hi" }),
  livePreviewMessage("Post", { title: { en: "Hi" } }, { locale: "de", defaultLocale: "en" }),
  localeMessage("de", "en"),
  readyMessage(["live", "blocks"]),
  editMessage(true),
  selectMessage("body", blockPathOf("body", 2)),
  selectMessage("body", null),
  blockSelectMessage("body", blockPathOf("body", 2, { field: "cells", index: 0 })),
  blockMoveMessage("body", blockPathOf("body", 2), blockPathOf("body", 0)),
  blockDuplicateMessage("body", blockPathOf("body", 1)),
  blockDeleteMessage("body", blockPathOf("body", 1, { field: "cells", index: 0 }, { field: "items", index: 3 })),
  blockAddMessage("body", blockPathOf("body", 4)),
  fieldFocusMessage("title"),
  fieldFocusMessage("body", { path: blockPathOf("body", 1), sub: "caption" }),
]

describe("the message catalogue", () => {
  it.each(everyMessage.map((m) => [m.type, m] as const))("%s round trips", (_type, message) => {
    expect(parseBridgeMessage(message)).toEqual(message)
  })

  it("stamps every message with the protocol version and a supatype: type", () => {
    for (const message of everyMessage) {
      expect(message.v).toBe(BRIDGE_VERSION)
      expect(message.type.startsWith("supatype:")).toBe(true)
    }
  })

  it("keeps the shipped live preview type name", () => {
    expect(livePreviewMessage("Post", {}).type).toBe("supatype:live-preview")
  })

  it("carries the locale fields only when given", () => {
    expect(livePreviewMessage("Post", {})).not.toHaveProperty("locale")
    expect(livePreviewMessage("Post", {}, { locale: "de", defaultLocale: "en" })).toMatchObject({
      locale: "de",
      defaultLocale: "en",
    })
  })
})

describe("refusing what is not a message", () => {
  const malformed: Array<[string, unknown]> = [
    ["null", null],
    ["a string", "supatype:ready"],
    ["an array", []],
    ["no type", { v: 1 }],
    ["an unknown type", { type: "supatype:nope", v: 1 }],
    ["a type from another library", { type: "webpackOk" }],
    ["no version", { type: "supatype:ready", features: [] }],
    ["another version", { type: "supatype:ready", v: 2, features: [] }],
    ["an unknown feature", { type: "supatype:ready", v: 1, features: ["teleport"] }],
    ["features that are not a list", { type: "supatype:ready", v: 1, features: "live" }],
    ["edit with a non-boolean", { type: "supatype:edit", v: 1, on: "yes" }],
    ["live preview with no model", { type: "supatype:live-preview", v: 1, data: {} }],
    ["live preview with array data", { type: "supatype:live-preview", v: 1, model: "Post", data: [] }],
    ["live preview with a numeric locale", { type: "supatype:live-preview", v: 1, model: "Post", data: {}, locale: 3 }],
    ["locale with no default", { type: "supatype:locale", v: 1, locale: "de" }],
    ["an empty field name", { type: "supatype:block-select", v: 1, field: "", path: blockPathOf("", 0) }],
    ["a missing field name", { type: "supatype:block-select", v: 1, path: blockPathOf("body", 0) }],
  ]
  it.each(malformed)("%s", (_name, value) => {
    expect(parseBridgeMessage(value)).toBeNull()
  })

  const badPaths: Array<[string, unknown]> = [
    ["a string", "2"],
    ["a bare index, as the first protocol draft had it", [2]],
    ["a string index", [{ field: "body", index: "2" }]],
    ["a negative index", [{ field: "body", index: -1 }]],
    ["a fractional index", [{ field: "body", index: 1.5 }]],
    ["NaN", [{ field: "body", index: Number.NaN }]],
    ["Infinity", [{ field: "body", index: Number.POSITIVE_INFINITY }]],
    ["a step with no field", [{ index: 0 }]],
    ["a step with an empty field", [{ field: "", index: 0 }]],
    ["a nested step with no field", [{ field: "body", index: 0 }, { index: 1 }]],
    ["an empty path", []],
    ["a path four deep", [0, 1, 2, 3].map((index) => ({ field: "body", index }))],
    ["a null where a path is required", null],
    ["an object", { 0: 1 }],
  ]
  const top = blockPathOf("body", 0)
  it.each(badPaths)("a block path that is %s", (_name, path) => {
    expect(parseBridgeMessage({ type: "supatype:block-select", v: 1, field: "body", path })).toBeNull()
    expect(parseBridgeMessage({ type: "supatype:block-add", v: 1, field: "body", at: path })).toBeNull()
    expect(parseBridgeMessage({ type: "supatype:block-move", v: 1, field: "body", from: path, to: top })).toBeNull()
    expect(parseBridgeMessage({ type: "supatype:block-move", v: 1, field: "body", from: top, to: path })).toBeNull()
  })

  it("accepts a path three deep and refuses four", () => {
    const three = blockPathOf("body", 0, { field: "cells", index: 1 }, { field: "items", index: 2 })
    expect(parseBridgeMessage(blockSelectMessage("body", three))).not.toBeNull()
    expect(parseBridgeMessage({ ...blockSelectMessage("body", top), path: [...three, { field: "more", index: 3 }] })).toBeNull()
  })

  it("refuses a path that does not start in the message's own field", () => {
    const other = blockPathOf("sidebar", 0)
    expect(parseBridgeMessage({ ...blockSelectMessage("body", top), path: other })).toBeNull()
    expect(parseBridgeMessage({ ...blockMoveMessage("body", top, top), to: other })).toBeNull()
    expect(parseBridgeMessage({ ...blockAddMessage("body", top), at: other })).toBeNull()
    expect(parseBridgeMessage({ ...selectMessage("body", top), path: other })).toBeNull()
    expect(parseBridgeMessage({ ...fieldFocusMessage("body", { path: top }), path: other })).toBeNull()
  })

  it("lets select clear the selection with null but not block-select", () => {
    expect(parseBridgeMessage(selectMessage("body", null))).not.toBeNull()
    expect(parseBridgeMessage({ ...blockSelectMessage("body", top), path: null })).toBeNull()
  })

  it("keeps the two blocks fields of one block type apart by the name each step carries", () => {
    const left = blockPathOf("body", 0, { field: "left", index: 1 })
    const right = blockPathOf("body", 0, { field: "right", index: 1 })
    expect(parseBridgeMessage(blockSelectMessage("body", left))).toEqual(blockSelectMessage("body", left))
    expect(parseBridgeMessage(blockSelectMessage("body", right))).toEqual(blockSelectMessage("body", right))
    expect(parseBridgeMessage(blockSelectMessage("body", left))).not.toEqual(blockSelectMessage("body", right))
  })

  it("refuses a field-focus with a bad optional path or sub", () => {
    expect(parseBridgeMessage({ ...fieldFocusMessage("a"), path: [{ field: "a", index: -1 }] })).toBeNull()
    expect(parseBridgeMessage({ ...fieldFocusMessage("a"), sub: 4 })).toBeNull()
  })
})

describe("previewMessageOf", () => {
  it("reads a message from an older Studio, which sends no version and no locale", () => {
    const old = { type: "supatype:live-preview", model: "Post", data: { title: "Hi" } }
    expect(previewMessageOf(old)).toEqual({ model: "Post", data: { title: "Hi" }, locale: null, defaultLocale: null })
  })

  it("reads the locale fields", () => {
    const message = livePreviewMessage("Post", {}, { locale: "de", defaultLocale: "en" })
    expect(previewMessageOf(message)).toMatchObject({ locale: "de", defaultLocale: "en" })
  })

  it("is null for any other message", () => {
    expect(previewMessageOf(readyMessage())).toBeNull()
    expect(previewMessageOf("x")).toBeNull()
  })
})

describe("lastIndex and pathKey", () => {
  const three = blockPathOf("body", 0, { field: "cells", index: 1 }, { field: "items", index: 2 })

  it("lastIndex is the index of the block the path ends at, and 0 for no path", () => {
    expect(lastIndex(three)).toBe(2)
    expect(lastIndex(blockPathOf("body", 5))).toBe(5)
    expect(lastIndex([])).toBe(0)
  })

  it("pathKey is one string per path, the same for equal paths and different for a different step", () => {
    expect(pathKey(three)).toBe(pathKey(blockPathOf("body", 0, { field: "cells", index: 1 }, { field: "items", index: 2 })))
    expect(pathKey(three)).not.toBe(pathKey(blockPathOf("body", 0, { field: "cells", index: 1 }, { field: "other", index: 2 })))
    expect(pathKey(three)).not.toBe(pathKey(blockPathOf("body", 0, { field: "cells", index: 1 })))
  })
})
