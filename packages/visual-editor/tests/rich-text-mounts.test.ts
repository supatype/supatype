// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest"
import { MountRegistry, type MountHandle } from "../src/rich-text/mounts.js"
import { RICHTEXT_EVENTS } from "@supatype/client/bindings"

afterEach(() => { document.body.innerHTML = "" })

function mountElement(field = "body"): HTMLElement {
  const element = document.createElement("div")
  element.setAttribute("data-supatype-richtext", "")
  element.setAttribute("data-supatype-field", field)
  return element
}

/** A site that answers every claim with ready, as the React mount does. */
function answerClaims(element: HTMLElement, log: string[]): void {
  element.addEventListener(RICHTEXT_EVENTS.claim, () => { log.push("claim"); element.dispatchEvent(new CustomEvent(RICHTEXT_EVENTS.ready)) })
  element.addEventListener(RICHTEXT_EVENTS.release, () => log.push("release"))
}

describe("MountRegistry", () => {
  it("claims a mount, starts editing on ready with its location, and releases it on stop", () => {
    const element = mountElement()
    document.body.append(element)
    const log: string[] = []
    answerClaims(element, log)
    const handle: MountHandle = { stop: vi.fn(() => { log.push("stopped") }) }
    const begin = vi.fn(() => handle)
    const registry = new MountRegistry(begin)
    registry.start()
    expect(begin).toHaveBeenCalledWith(element, { field: "body" })
    registry.stop()
    expect(log).toEqual(["claim", "stopped", "release"])
  })

  it("leaves a mount outside what is being edited alone", () => {
    const element = mountElement()
    document.body.append(element)
    answerClaims(element, [])
    const begin = vi.fn(() => ({ stop: () => undefined }))
    const registry = new MountRegistry(begin, () => false)
    registry.start()
    expect(begin).not.toHaveBeenCalled()
    registry.stop()
  })

  it("does not start editing until the site says it is ready", () => {
    const element = mountElement()
    document.body.append(element)
    const begin = vi.fn(() => ({ stop: () => undefined }))
    const registry = new MountRegistry(begin)
    registry.start()
    expect(begin).not.toHaveBeenCalled()
    registry.stop()
  })

  it("asks again until a site that was not yet listening answers, then stops asking", () => {
    vi.useFakeTimers()
    const element = mountElement()
    document.body.append(element)
    const begin = vi.fn(() => ({ stop: () => undefined }))
    const registry = new MountRegistry(begin)
    registry.start()
    vi.advanceTimersByTime(200)
    const log: string[] = []
    answerClaims(element, log)
    vi.advanceTimersByTime(5000)
    expect(log).toEqual(["claim"])
    expect(begin).toHaveBeenCalledTimes(1)
    registry.stop()
    vi.useRealTimers()
  })

  it("gives up asking a site that never answers, and stops asking when editing stops", () => {
    vi.useFakeTimers()
    const element = mountElement()
    document.body.append(element)
    const claimed = vi.fn()
    element.addEventListener(RICHTEXT_EVENTS.claim, claimed)
    const registry = new MountRegistry(() => ({ stop: () => undefined }))
    registry.start()
    vi.advanceTimersByTime(120_000)
    expect(claimed).toHaveBeenCalledTimes(40)
    registry.stop()
    const second = new MountRegistry(() => ({ stop: () => undefined }))
    second.start()
    second.stop()
    vi.advanceTimersByTime(120_000)
    expect(claimed).toHaveBeenCalledTimes(41)
    vi.useRealTimers()
  })

  it("claims a mount that appears later, and releases one that goes", async () => {
    const begin = vi.fn(() => ({ stop: vi.fn() }))
    const registry = new MountRegistry(begin)
    registry.start()
    const element = mountElement("intro")
    const log: string[] = []
    answerClaims(element, log)
    document.body.append(element)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(begin).toHaveBeenCalledTimes(1)
    element.remove()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(log).toEqual(["claim", "release"])
    registry.stop()
  })

  it("claims each mount once however often the page changes", async () => {
    const element = mountElement()
    document.body.append(element)
    const log: string[] = []
    answerClaims(element, log)
    const registry = new MountRegistry(() => ({ stop: () => undefined }))
    registry.start()
    document.body.append(document.createElement("p"))
    element.append("text")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(log).toEqual(["claim"])
    registry.stop()
  })

  it("leaves a mount with no field marker alone", () => {
    const element = document.createElement("div")
    element.setAttribute("data-supatype-richtext", "")
    document.body.append(element)
    const claimed = vi.fn()
    element.addEventListener(RICHTEXT_EVENTS.claim, claimed)
    const registry = new MountRegistry(() => ({ stop: () => undefined }))
    registry.start()
    expect(claimed).not.toHaveBeenCalled()
    registry.stop()
  })
})
