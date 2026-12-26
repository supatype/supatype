// @vitest-environment jsdom
// Its own file: the loader keeps the first module it imports, so no other test may load one first.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { editMessage, fieldInputMessage, livePreviewMessage, selectMessage } from "@supatype/client/bindings"
import { createBridge, type Bridge, type BridgeOptions } from "../src/bridge.js"
import type { EditContext } from "../src/edit-context.js"
import { STUDIO, deliver, frameThisPage, sent, unframeThisPage, type Framed } from "./helpers.js"

declare global {
  var richContext: EditContext | undefined
}

let framed: Framed
let bridge: Bridge

function start(options: BridgeOptions): void {
  bridge = createBridge(options)
}

beforeEach(() => {
  framed = frameThisPage()
})

afterEach(() => {
  bridge.destroy()
  unframeThisPage()
  vi.restoreAllMocks()
})

describe("rich text", () => {
  /** A stand-in for the lazy module that keeps the context it was started with. */
  const module = "data:text/javascript,export function startRichText(ctx){globalThis.richContext=ctx;globalThis.richStops??=0;return{stop(){globalThis.richStops+=1}}}"
  const context = (): EditContext => {
    const started = globalThis.richContext
    if (started === undefined) throw new Error("the module was not started")
    return started
  }
  const stops = (): number => Number(Reflect.get(globalThis, "richStops") ?? 0)
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50))

  it("starts the module when editing turns on, gives it what Studio sends, and stops it when editing turns off", async () => {
    globalThis.richContext = undefined
    start({ studioOrigin: STUDIO, richTextUrl: module })
    deliver(livePreviewMessage("Page", { title: "one" }), framed.studio)
    deliver(editMessage(true), framed.studio)
    await settle()
    expect(context().live()?.data).toEqual({ title: "one" })
    const heard: unknown[] = []
    context().onLive((next) => heard.push(next.data))
    context().onSelect((field, path) => heard.push([field, path]))
    deliver(livePreviewMessage("Page", { title: "two" }), framed.studio)
    deliver(selectMessage("body", null), framed.studio)
    expect(heard).toEqual([{ title: "two" }, ["body", null]])
    context().send(fieldInputMessage("title", "three"))
    expect(sent(framed.posted).at(-1)).toEqual(fieldInputMessage("title", "three"))
    const before = stops()
    deliver(editMessage(false), framed.studio)
    expect(stops()).toBe(before + 1)
  })
})
