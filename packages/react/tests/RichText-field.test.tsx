// @vitest-environment jsdom
import React, { act } from "react"
import { createRoot, hydrateRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { RICHTEXT_EVENTS, type SlotDetail } from "@supatype/client/bindings"
import type { RichTextContent, RichTextNode } from "@supatype/common/richtext"
import { RichText, type RichTextBlockProps } from "../src/RichText.js"

const run = (words: string): RichTextNode => ({ type: "text", version: 1, text: words, format: 0, detail: 0, mode: "normal", style: "" })
const paragraph = (words: string): RichTextNode => ({ type: "paragraph", version: 1, format: "", indent: 0, direction: null, children: [run(words)] })
const block = (type: string, data: Record<string, unknown>): RichTextNode => ({ type: "supatype-block", version: 1, block: { type, data } })
const doc = (...children: RichTextNode[]): RichTextContent => ({ root: { type: "root", version: 1, children } })

function Hero({ block: entry, data }: RichTextBlockProps): React.ReactElement {
  return <section data-type={entry.type}>{String(data["heading"])}</section>
}

const mounted: Array<{ root: Root; host: HTMLElement }> = []

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true)
})

afterEach(() => {
  for (const { root, host } of mounted.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
})

function mount(element: React.ReactElement): HTMLElement {
  const host = document.createElement("div")
  document.body.append(host)
  const root = createRoot(host)
  mounted.push({ root, host })
  act(() => root.render(element))
  return host
}

function field(host: HTMLElement): HTMLElement {
  const el = host.querySelector<HTMLElement>("[data-supatype-richtext]")
  if (el === null) throw new Error("no mount")
  return el
}

const fire = (el: HTMLElement, name: string, detail?: unknown): void => {
  act(() => {
    el.dispatchEvent(new CustomEvent(name, { detail }))
  })
}

describe("RichText without field", () => {
  it("prints exactly what it printed before the field prop existed", () => {
    const content = doc(paragraph("before"), block("hero", { heading: "Hi" }), block("ghost", {}), paragraph("after"))
    const html = renderToString(<RichText content={content} className="prose" as="article" blocks={{ hero: Hero }} />)
    expect(html).toBe(
      '<article class="prose"><p>before</p><section data-type="hero">Hi</section><div data-supatype-block-type="ghost" aria-hidden="true">Block: ghost</div><p>after</p></article>',
    )
  })

  it("prints nothing for null content", () => {
    expect(renderToString(<RichText content={null} />)).toBe("")
  })
})

describe("RichText with field", () => {
  it("prints the same tree with the attributes the editor finds it by", () => {
    const html = renderToString(<RichText field="body" content={doc(paragraph("hi"))} className="prose" />)
    expect(html).toBe('<div data-supatype-field="body" data-supatype-richtext="" class="prose"><p>hi</p></div>')
  })

  it("still prints the wrapper for an empty document, so there is something to edit", () => {
    expect(renderToString(<RichText field="body" content={null} />)).toBe('<div data-supatype-field="body" data-supatype-richtext=""></div>')
  })

  it("marks a block with its root index and type, and wraps a component without adding a box", () => {
    const content = doc(paragraph("a"), paragraph("b"), block("hero", { heading: "Hi" }), block("ghost", {}))
    const html = renderToString(<RichText field="body" content={content} blocks={{ hero: Hero }} />)
    expect(html).toContain('<div style="display:contents" data-supatype-node="2" data-supatype-block-type="hero"><section data-type="hero">Hi</section></div>')
    expect(html).toContain('data-supatype-block-type="ghost"')
    expect(html).toContain('data-supatype-node="3"')
  })

  it("renders the same markup on the client as on the server, so hydration is safe", () => {
    const content = doc(paragraph("a"), block("hero", { heading: "Hi" }))
    const element = <RichText field="body" content={content} blocks={{ hero: Hero }} />
    const host = document.createElement("div")
    host.innerHTML = renderToString(element)
    document.body.append(host)
    const problems: unknown[] = []
    let root: Root | undefined
    act(() => {
      root = hydrateRoot(host, element, { onRecoverableError: (error) => problems.push(error) })
    })
    if (root !== undefined) mounted.push({ root, host })
    expect(problems).toEqual([])
    expect(field(host).getAttribute("data-supatype-field")).toBe("body")
    expect(host.querySelector("section")?.textContent).toBe("Hi")
  })

  it("empties the element on claim, then says ready once the children are gone", () => {
    const host = mount(<RichText field="body" content={doc(paragraph("hi"))} />)
    const el = field(host)
    let childrenAtReady = -1
    el.addEventListener(RICHTEXT_EVENTS.ready, () => {
      childrenAtReady = el.childNodes.length
    })
    expect(el.childNodes.length).toBe(1)
    fire(el, RICHTEXT_EVENTS.claim)
    expect(childrenAtReady).toBe(0)
    expect(field(host)).toBe(el)
  })

  it("does not say ready before a claim", () => {
    let heard = 0
    const host = document.createElement("div")
    host.addEventListener(RICHTEXT_EVENTS.ready, () => (heard += 1), true)
    document.body.append(host)
    const root = createRoot(host)
    mounted.push({ root, host })
    act(() => root.render(<RichText field="body" content={doc(paragraph("hi"))} />))
    expect(field(host).getAttribute("data-supatype-field")).toBe("body")
    expect(heard).toBe(0)
  })

  it("draws static content again on release, from the latest content, over whatever the editor left", () => {
    const host = mount(<RichText field="body" content={doc(paragraph("old"))} />)
    const el = field(host)
    fire(el, RICHTEXT_EVENTS.claim)
    el.append("editor text")
    act(() => mounted[0]?.root.render(<RichText field="body" content={doc(paragraph("new"))} />))
    expect(el.childNodes.length).toBe(1)
    fire(el, RICHTEXT_EVENTS.release)
    expect(el.innerHTML).toBe("<p>new</p>")
  })

  it("keeps its static content when a release follows a claim before React would have committed", () => {
    const host = mount(<RichText field="body" content={doc(paragraph("hi"))} />)
    const el = field(host)
    act(() => {
      el.dispatchEvent(new CustomEvent(RICHTEXT_EVENTS.claim))
      el.dispatchEvent(new CustomEvent(RICHTEXT_EVENTS.release))
    })
    expect(el.innerHTML).toBe("<p>hi</p>")
  })

  it("keeps the same tag and class while claimed", () => {
    const host = mount(<RichText field="body" as="article" className="prose" content={doc(paragraph("hi"))} />)
    const el = field(host)
    fire(el, RICHTEXT_EVENTS.claim)
    expect(el.tagName).toBe("ARTICLE")
    expect(el.className).toBe("prose")
  })
})

describe("RichText block slots", () => {
  const slot = (key: string, type: string, data: Record<string, unknown>): { el: HTMLElement; detail: SlotDetail } => {
    const el = document.createElement("div")
    return { el, detail: { key, element: el, block: { type, data } } }
  }

  it("draws the site's component into the slot element, with data resolved for the locale", () => {
    const host = mount(<RichText field="body" content={null} blocks={{ hero: Hero }} locale="de" fallbackLocale="en" locales={["en", "de"]} />)
    const el = field(host)
    fire(el, RICHTEXT_EVENTS.claim)
    const { el: target, detail } = slot("a", "hero", { heading: { en: "Hi", de: "" } })
    el.append(target)
    fire(el, RICHTEXT_EVENTS.slot, detail)
    expect(target.innerHTML).toBe('<section data-type="hero">Hi</section>')
  })

  it("prints the placeholder for a block type with no component", () => {
    const host = mount(<RichText field="body" content={null} blocks={{ hero: Hero }} />)
    const el = field(host)
    fire(el, RICHTEXT_EVENTS.claim)
    const { el: target, detail } = slot("a", "ghost", { x: 1 })
    el.append(target)
    fire(el, RICHTEXT_EVENTS.slot, detail)
    expect(target.innerHTML).toBe('<div data-supatype-block-type="ghost">Block: ghost</div>')
  })

  it("removes the component when its slot is gone, and ignores a malformed slot event", () => {
    const host = mount(<RichText field="body" content={null} blocks={{ hero: Hero }} />)
    const el = field(host)
    fire(el, RICHTEXT_EVENTS.claim)
    const { el: target, detail } = slot("a", "hero", { heading: "Hi" })
    el.append(target)
    fire(el, RICHTEXT_EVENTS.slot, detail)
    fire(el, RICHTEXT_EVENTS.slot, { key: "b", element: "nope", block: {} })
    expect(target.childNodes.length).toBe(1)
    fire(el, RICHTEXT_EVENTS.slotGone, { key: "a" })
    expect(target.childNodes.length).toBe(0)
  })

  it("updates a slot that is announced again with new data", () => {
    const host = mount(<RichText field="body" content={null} blocks={{ hero: Hero }} />)
    const el = field(host)
    fire(el, RICHTEXT_EVENTS.claim)
    const first = slot("a", "hero", { heading: "One" })
    el.append(first.el)
    fire(el, RICHTEXT_EVENTS.slot, first.detail)
    fire(el, RICHTEXT_EVENTS.slot, { ...first.detail, block: { type: "hero", data: { heading: "Two" } } })
    expect(first.el.textContent).toBe("Two")
  })
})
