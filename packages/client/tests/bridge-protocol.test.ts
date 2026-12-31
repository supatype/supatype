import { describe, expect, it } from "vitest"
import {
  BRIDGE_VERSION,
  assetUrlsMessage,
  blockAddMessage,
  blockDeleteMessage,
  blockDeselectMessage,
  blockDuplicateMessage,
  blockMoveMessage,
  blockPathOf,
  blockSelectMessage,
  browseMessage,
  editMessage,
  fieldFocusMessage,
  fieldInputMessage,
  insertAtMessage,
  lastIndex,
  livePreviewMessage,
  localeMessage,
  parseBridgeMessage,
  pathKey,
  previewMessageOf,
  readyMessage,
  recordKey,
  recordOpenMessage,
  recordSavedMessage,
  selectMessage,
  siblingPath,
  stepIndex,
} from "../src/bindings.js"

// One definition of every message Studio and a framed page exchange. A constructor's output must
// parse back to itself, and anything that is not a well-formed message must parse to null.

const everyMessage = [
  livePreviewMessage("Post", { title: "Hi" }),
  livePreviewMessage("Post", { title: { en: "Hi" } }, { locale: "de", defaultLocale: "en" }),
  localeMessage("de", "en"),
  assetUrlsMessage({ "https://cdn.example.com/private/a.png": "https://api.example.com/storage/v1/object/sign/private/a.png?token=t" }),
  assetUrlsMessage({}),
  readyMessage(["live", "blocks"]),
  editMessage(true),
  editMessage(true, { model: "Unit", id: "7" }),
  editMessage(true, { model: "Home" }),
  browseMessage(true),
  browseMessage(true, 0.5),
  recordOpenMessage({ model: "Unit", id: "7" }, "description"),
  recordOpenMessage({ model: "Home" }),
  recordSavedMessage({ model: "Unit", id: "7" }, ["name", "price"]),
  selectMessage("body", blockPathOf("body", 2)),
  selectMessage("body", null),
  blockSelectMessage("body", blockPathOf("body", 2, { field: "cells", index: 0 })),
  blockDeselectMessage(),
  blockMoveMessage("body", blockPathOf("body", 2), blockPathOf("body", 0)),
  blockDuplicateMessage("body", blockPathOf("body", 1)),
  blockDeleteMessage("body", blockPathOf("body", 1, { field: "cells", index: 0 }, { field: "items", index: 3 })),
  blockAddMessage("body", blockPathOf("body", 4)),
  fieldFocusMessage("title"),
  fieldFocusMessage("body", { path: blockPathOf("body", 1), sub: "caption" }),
  fieldInputMessage("title", "Hello"),
  fieldInputMessage("body", { root: { children: [] } }),
  fieldInputMessage("body", "caption text", { path: blockPathOf("body", 1), sub: "caption" }),
  insertAtMessage("body", blockPathOf("body", 2), 120, 48.5),
  selectMessage("body", [{ field: "body", node: 3 }]),
  blockAddMessage("body", [{ field: "body", node: 0 }]),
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

  it("refuses a deselect from another protocol version", () => {
    expect(parseBridgeMessage({ type: "supatype:block-deselect", v: 2 })).toBeNull()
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

const nodeStep = { field: "body", node: 3 }
const withNode = (extra: Record<string, unknown>) => ({ ...fieldInputMessage("body", "x"), ...extra })

describe("field-input", () => {
  it("carries path and sub only when given", () => {
    expect(fieldInputMessage("title", "Hi")).not.toHaveProperty("path")
    expect(fieldInputMessage("title", "Hi")).not.toHaveProperty("sub")
  })

  it("refuses a missing field, a missing value and a value that is neither text nor an object", () => {
    const { field: _field, ...noField } = fieldInputMessage("title", "Hi")
    const { value: _value, ...noValue } = fieldInputMessage("title", "Hi")
    for (const bad of [noField, noValue, withNode({ value: 4 }), withNode({ value: null }), withNode({ value: ["a"] }), withNode({ field: "" })]) {
      expect(parseBridgeMessage(bad)).toBeNull()
    }
  })

  it("refuses a path that does not start in its field, and a bad sub", () => {
    expect(parseBridgeMessage(withNode({ path: blockPathOf("other", 0) }))).toBeNull()
    expect(parseBridgeMessage(withNode({ path: blockPathOf("body", 0), sub: "" }))).toBeNull()
  })
})

describe("insert-at", () => {
  it("round trips with its coordinates", () => {
    expect(parseBridgeMessage(insertAtMessage("body", blockPathOf("body", 1), 10, 20))).toMatchObject({ x: 10, y: 20 })
  })

  it("refuses NaN, infinite, missing and non-number coordinates", () => {
    const ok = insertAtMessage("body", blockPathOf("body", 1), 1, 2)
    for (const bad of [{ x: NaN }, { y: Infinity }, { x: -Infinity }, { x: "1" }, { y: null }, { x: undefined }]) {
      expect(parseBridgeMessage({ ...ok, ...bad })).toBeNull()
    }
  })

  it("refuses a missing field, a missing position and a position outside the field", () => {
    const ok = insertAtMessage("body", blockPathOf("body", 1), 1, 2)
    expect(parseBridgeMessage({ ...ok, default: "yes" })).toBeNull()
    expect(parseBridgeMessage(insertAtMessage("body", blockPathOf("body", 1), 1, 2, { default: true }))).toMatchObject({ default: true })
    expect(parseBridgeMessage({ ...ok, field: "" })).toBeNull()
    expect(parseBridgeMessage({ ...ok, at: undefined })).toBeNull()
    expect(parseBridgeMessage({ ...ok, at: blockPathOf("other", 1) })).toBeNull()
  })
})

describe("the text and richtext features", () => {
  it("are accepted in ready, and an unknown feature still is not", () => {
    expect(parseBridgeMessage(readyMessage(["live", "text", "richtext"]))).not.toBeNull()
    expect(parseBridgeMessage({ ...readyMessage(), features: ["live", "sparkles"] })).toBeNull()
  })
})

describe("a page that offers its records", () => {
  it("says so in a field of its own, which the guard keeps to a boolean", () => {
    const ready = readyMessage(["live"], { records: true })
    expect(parseBridgeMessage(ready)).toEqual(ready)
    expect(ready.features).toEqual(["live"])
    expect(parseBridgeMessage({ ...ready, records: "yes" })).toBeNull()
  })
})

describe("asset urls", () => {
  it("are refused unless every value is a string", () => {
    expect(parseBridgeMessage({ ...assetUrlsMessage({}), urls: { a: 1 } })).toBeNull()
    expect(parseBridgeMessage({ ...assetUrlsMessage({}), urls: ["a"] })).toBeNull()
    expect(parseBridgeMessage({ ...assetUrlsMessage({}), urls: "a" })).toBeNull()
  })
})

describe("a node step", () => {
  it("addresses a block in a rich text document and is accepted as the first step", () => {
    expect(parseBridgeMessage(blockSelectMessage("body", [nodeStep]))).not.toBeNull()
    expect(parseBridgeMessage(blockSelectMessage("body", [nodeStep, { field: "cells", index: 0 }]))).not.toBeNull()
  })

  it("is accepted as the last step: a rich text field inside a block", () => {
    const inBlock = [{ field: "sections", index: 2 }, { field: "body", node: 3 }]
    expect(parseBridgeMessage(blockSelectMessage("sections", inBlock))).not.toBeNull()
    expect(parseBridgeMessage(blockAddMessage("sections", [{ field: "sections", index: 0 }, { field: "cells", index: 1 }, { field: "body", node: 0 }]))).not.toBeNull()
  })

  it("is refused in the middle, or twice, or past three steps", () => {
    expect(parseBridgeMessage(blockSelectMessage("sections", [{ field: "sections", index: 0 }, { field: "body", node: 1 }, { field: "cells", index: 0 }]))).toBeNull()
    expect(parseBridgeMessage(blockSelectMessage("body", [nodeStep, { field: "cells", node: 1 }]))).toBeNull()
    expect(parseBridgeMessage(blockSelectMessage("sections", [{ field: "sections", index: 0 }, { field: "a", index: 0 }, { field: "b", index: 0 }, { field: "body", node: 1 }]))).toBeNull()
  })

  it("is refused with a bad node, or with neither an index nor a node", () => {
    for (const bad of [{ field: "body", node: -1 }, { field: "body", node: 1.5 }, { field: "body", node: "1" }, { field: "body" }]) {
      expect(parseBridgeMessage({ ...blockSelectMessage("body", [nodeStep]), path: [bad] })).toBeNull()
    }
  })

  it("must still start in the own field of the message", () => {
    expect(parseBridgeMessage(blockSelectMessage("body", [{ field: "other", node: 1 }]))).toBeNull()
  })

  it("is read by lastIndex, stepIndex, pathKey and siblingPath as a position among siblings of its own kind", () => {
    expect(lastIndex([nodeStep])).toBe(3)
    expect(stepIndex(nodeStep)).toBe(3)
    expect(pathKey([nodeStep])).toBe("body#3")
    expect(pathKey([nodeStep])).not.toBe(pathKey([{ field: "body", index: 3 }]))
    expect(siblingPath([nodeStep], 5)).toEqual([{ field: "body", node: 5 }])
    expect(siblingPath([{ field: "body", index: 3 }], 5)).toEqual([{ field: "body", index: 5 }])
  })
})

describe("record messages", () => {
  const unit = { model: "Unit", id: "7" }

  it("leave out the record and field that were not given", () => {
    expect(editMessage(false)).not.toHaveProperty("record")
    expect(recordOpenMessage(unit)).not.toHaveProperty("field")
  })

  it("are refused with a record that names no model, a numeric or empty id, or bad field names", () => {
    for (const record of [{}, { model: "" }, { model: "Unit", id: 7 }, { model: "Unit", id: "" }]) {
      expect(parseBridgeMessage({ ...recordOpenMessage(unit), record })).toBeNull()
      expect(parseBridgeMessage({ ...editMessage(true, unit), record })).toBeNull()
    }
    expect(parseBridgeMessage({ ...recordOpenMessage(unit), field: "" })).toBeNull()
    expect(parseBridgeMessage({ ...recordSavedMessage(unit, []), fields: [1] })).toBeNull()
    expect(parseBridgeMessage({ ...browseMessage(true), on: "yes" })).toBeNull()
    expect(parseBridgeMessage({ ...browseMessage(true), scale: 0 })).toBeNull()
  })

  it("key equal records the same and different records apart", () => {
    expect(recordKey({ model: "Unit", id: "7" })).toBe(recordKey(unit))
    expect(recordKey({ model: "Unit" })).not.toBe(recordKey(unit))
    expect(recordKey({ model: "Unit", id: "8" })).not.toBe(recordKey(unit))
  })
})
