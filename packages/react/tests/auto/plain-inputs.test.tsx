// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { FieldInput } from "../../src/auto/inputs/FieldInput.js"
import { BlocksInput } from "../../src/auto/inputs/BlocksInput.js"
import { ButtonInput } from "../../src/auto/inputs/ButtonInput.js"
import { FileFieldInput } from "../../src/auto/inputs/FileFieldInput.js"
import { ImageInput } from "../../src/auto/inputs/ImageInput.js"
import { PublishInput } from "../../src/auto/inputs/PublishInput.js"
import { SlugInput } from "../../src/auto/inputs/SlugInput.js"
import { InputForWidget } from "../../src/auto/inputs/FieldInput.js"
import { act, button, choose, click, elementOf, field, inputProps, isolateEachTest, key, mount, partOf, settle, showInput, testField, type, type Sent } from "./support.js"

/**
 * The plain inputs draw through the parts (`data-part` names which), and what a person does with
 * them still works: typing, switching, picking, uploading, dropping and refilling from the keyboard
 * as well as the pointer.
 */

isolateEachTest()

const uploads = (sent: Sent[]): Sent[] => sent.filter((r) => r.method === "POST" && r.url.pathname.includes("/storage/v1/object/") && !r.url.pathname.includes("/list/"))

describe("the plain inputs", () => {
  it.each([
    ["text", testField({ name: "title" })],
    ["number", testField({ name: "count", widget: "number" })],
    ["date", testField({ name: "day", widget: "date" })],
    ["currency", testField({ name: "price", widget: "currency" })],
    ["colour", testField({ name: "tint", widget: "color" })],
  ])("draw a %s field with the Input part", async (_, config) => {
    const { container } = await showInput(<InputForWidget {...inputProps(config)} />)
    expect(partOf(field(container, config.name))).toBe("Input")
  })

  it("draws a long text field with Textarea and a choice with Select", async () => {
    const { container } = await showInput(
      <>
        <InputForWidget {...inputProps(testField({ name: "body", widget: "textarea" }))} />
        <InputForWidget {...inputProps(testField({ name: "kind", widget: "select", options: { values: ["a", "b"] } }))} />
      </>,
    )
    expect(partOf(field(container, "body"))).toBe("Textarea")
    expect(partOf(field(container, "kind"))).toBe("Select")
  })

  it("hands the form the typed text, and null when it is emptied", async () => {
    const p = inputProps(testField({ name: "title" }), "abc")
    const { container } = await showInput(<InputForWidget {...p} />)
    await type(elementOf(container, "#field-title", HTMLInputElement), "Hello")
    expect(p.onChange).toHaveBeenLastCalledWith("Hello")
    await type(elementOf(container, "#field-title", HTMLInputElement), "")
    expect(p.onChange).toHaveBeenLastCalledWith(null)
  })

  it("draws a yes/no field as a Switch that hands the form the new value", async () => {
    const p = inputProps(testField({ name: "featured", label: "Featured", widget: "boolean" }), false)
    const { container } = await showInput(<InputForWidget {...p} />)
    const toggle = elementOf(container, "#field-featured", HTMLButtonElement)
    expect(partOf(toggle)).toBe("Switch")
    await click(toggle)
    expect(p.onChange).toHaveBeenCalledWith(true)
  })

  it("disables a read-only yes/no field's switch", async () => {
    const { container } = await showInput(<InputForWidget {...inputProps(testField({ name: "featured", widget: "boolean" }), true, { readOnly: true })} />)
    expect(elementOf(container, "#field-featured", HTMLButtonElement).disabled).toBe(true)
  })

  it("refills a slug from its source with an IconButton", async () => {
    const p = inputProps(testField({ name: "slug", widget: "slug" }), "old", { record: { title: "Hello World" } })
    const { container } = await showInput(<InputForWidget {...p} />)
    const refill = button(container, "Regenerate slug from title")
    expect(partOf(refill)).toBe("IconButton")
    await click(refill)
    expect(p.onChange).toHaveBeenLastCalledWith("hello-world")
  })

  it("follows its source while a record is created, until the editor types over it", async () => {
    const onChange = vi.fn<(value: unknown) => void>()
    const slug = (title: string, value: unknown): React.ReactElement => (
      <SlugInput config={testField({ name: "slug", widget: "slug" })} value={value} onChange={onChange} readOnly={false} record={{ title }} slugFollowSource />
    )
    const view = await showInput(slug("Hello", null))
    expect(onChange).toHaveBeenLastCalledWith("hello")
    await act(() => { view.root.render(slug("Hello there", "hello")) })
    expect(onChange).toHaveBeenLastCalledWith("hello-there")
    await type(elementOf(view.container, "#field-slug", HTMLInputElement), "mine")
    expect(onChange).toHaveBeenLastCalledWith("mine")
    onChange.mockClear()
    await act(() => { view.root.render(slug("Another title", "mine")) })
    expect(onChange).not.toHaveBeenCalled()
  })

  it("refills derived text from its sources", async () => {
    const config = testField({ name: "summary", widget: "derivedText", options: { sources: ["title", "subtitle"] } })
    const p = inputProps(config, "typed", { record: { title: "Big", subtitle: "News" } })
    const { container } = await showInput(<InputForWidget {...p} />)
    expect(partOf(field(container, "summary"))).toBe("Input")
    await click(button(container, "Refill preview from title, subtitle"))
    expect(p.onChange).toHaveBeenLastCalledWith("Big News")
  })

  it("shows why a field was refused under it, and marks the control", async () => {
    const { container } = await showInput(<FieldInput {...inputProps(testField({ name: "title" }), "x", { error: "Too short" })} />)
    expect(container.querySelector("#field-title-error")?.textContent).toBe("Too short")
    expect(container.querySelector("[role=alert]")?.textContent).toBe("Too short")
    expect(field(container, "title")?.getAttribute("aria-invalid")).toBe("true")
    expect(field(container, "title")?.getAttribute("aria-describedby")).toBe("field-title-error")
  })

  it("counts the characters of a field with a limit", async () => {
    const config = testField({ name: "title", validation: { maxLength: 10 } })
    const { container } = await showInput(<InputForWidget {...inputProps(config, "abc")} />)
    expect(container.textContent).toContain("3 / 10")
  })
})

describe("the publish input", () => {
  it("shows the status as a Badge and moves it with Buttons", async () => {
    const p = inputProps(testField({ name: "status", widget: "publish" }), "draft")
    const { container } = await showInput(<PublishInput {...p} />)
    const badge = container.querySelector("[data-part=Badge]")
    expect(badge?.textContent).toBe("draft")
    const publish = button(container, "Publish")
    expect(partOf(publish)).toBe("Button")
    await click(publish)
    expect(p.onChange).toHaveBeenCalledWith("published")
  })

  it("offers one way to schedule a draft, which sets the status and asks for no date it could not save", async () => {
    const p = inputProps(testField({ name: "status", widget: "publish" }), "draft")
    const { container } = await showInput(<PublishInput {...p} />)
    const scheduling = Array.from(container.querySelectorAll("button")).filter((b) => /^Schedule/.test(b.textContent ?? ""))
    expect(scheduling).toHaveLength(1)
    await click(button(container, "Schedule"))
    expect(p.onChange).toHaveBeenCalledWith("scheduled")
    expect(container.querySelector("input[type=datetime-local]")).toBeNull()
  })

  it("offers no move on a read-only field", async () => {
    const { container } = await showInput(<PublishInput {...inputProps(testField({ name: "status", widget: "publish" }), "draft", { readOnly: true })} />)
    expect(container.querySelectorAll("button")).toHaveLength(0)
  })
})

describe("the file input", () => {
  it("chooses a file with a Button and a hidden FileInput, and stores the upload", async () => {
    const p = inputProps(testField({ name: "doc", label: "Document", widget: "file", options: { bucket: "files" } }))
    const { container, sent } = await showInput(<FileFieldInput {...p} />)
    expect(partOf(button(container, "Choose file"))).toBe("Button")
    const input = elementOf(container, "[data-part=FileInput]", HTMLInputElement)
    expect(input.hidden).toBe(true)
    await choose(input, [new File(["x"], "spec.pdf", { type: "application/pdf" })])
    expect(uploads(sent)).toHaveLength(1)
    expect(p.onChange).toHaveBeenCalledWith(expect.objectContaining({ bucket: "files", mimeType: "application/pdf" }))
  })
})

/** A drop of `file` on `target`, carrying it as the browser's drag data does. */
async function drop(target: Element, file: File): Promise<void> {
  const event = new Event("drop", { bubbles: true, cancelable: true })
  Object.defineProperty(event, "dataTransfer", { value: { files: [file] } })
  await act(() => { target.dispatchEvent(event) })
  await settle()
}

describe("the image input", () => {
  const IMAGE = testField({ name: "cover", label: "Cover", widget: "image", options: { bucket: "images" } })
  const png = (): File => new File(["x"], "pic.png", { type: "image/png" })

  it("asks for an image in a DropZone, with Buttons and a FileInput", async () => {
    const { container } = await showInput(<ImageInput {...inputProps(IMAGE)} />)
    expect(container.querySelector("[data-part=DropZone]")).not.toBeNull()
    expect(partOf(button(container, "Upload"))).toBe("Button")
    expect(partOf(button(container, "Select from bucket"))).toBe("Button")
    expect(container.querySelector("[data-part=FileInput]")).not.toBeNull()
  })

  it("uploads an image dropped on the field and stores it", async () => {
    const p = inputProps(IMAGE)
    const { container, sent } = await showInput(<ImageInput {...p} />)
    await drop(elementOf(container, "[data-part=DropZone]", HTMLElement), png())
    expect(uploads(sent)).toHaveLength(1)
    expect(p.onChange).toHaveBeenCalledWith(expect.objectContaining({ bucket: "images", mimeType: "image/png" }))
  })

  it("takes no drop on a read-only field", async () => {
    const p = inputProps(IMAGE, null, { readOnly: true })
    const { container, sent } = await showInput(<ImageInput {...p} />)
    await drop(elementOf(container, "[data-part=DropZone]", HTMLElement), png())
    expect(uploads(sent)).toHaveLength(0)
    expect(p.onChange).not.toHaveBeenCalled()
  })

  it("picks from the bucket in a Modal, which Escape closes", async () => {
    const { container } = await showInput(<ImageInput {...inputProps(IMAGE)} />)
    await click(button(container, "Select from bucket"))
    const modal = document.body.querySelector("[data-part=Modal]")
    expect(modal?.getAttribute("role")).toBe("dialog")
    expect(partOf(document.body.querySelector("input[type=search]"))).toBe("Input")
    await key(document.body, "Escape")
    expect(document.body.querySelector("[data-part=Modal]")).toBeNull()
  })
})

describe("the button input", () => {
  it("opens its panel from a DisclosureButton the field's label names", async () => {
    const config = testField({ name: "cta", label: "Call to action", widget: "button" })
    const { container } = await showInput(<InputForWidget {...inputProps(config, { label: "Book", href: "/book" })} />)
    const summary = elementOf(container, "#field-cta", HTMLButtonElement)
    expect(partOf(summary)).toBe("DisclosureButton")
    expect(summary.getAttribute("aria-expanded")).toBe("false")
    await click(summary)
    expect(partOf(field(container, "cta-label"))).toBe("Input")
    expect(container.querySelector("[data-part=ButtonLink]")?.getAttribute("href")).toBe("/book")
  })

  it("hands the form the edited button", async () => {
    const p = inputProps(testField({ name: "cta", widget: "button" }), null)
    const { container } = await showInput(<ButtonInput {...p} />)
    await type(elementOf(container, "#field-cta-label", HTMLInputElement), "Go")
    expect(p.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ label: "Go" }))
  })
})

describe("the blocks input", () => {
  it("draws each block as a Card with IconButtons", async () => {
    const config = testField({ name: "body", widget: "blocks", options: { blockTypes: [{ name: "hero", label: "Hero", fields: [] }] } })
    const { container } = await showInput(<BlocksInput {...inputProps(config, [{ type: "hero", data: {} }])} />)
    expect(container.querySelector("[data-block-header]")?.closest("[data-part=Card]")).not.toBeNull()
    expect(partOf(button(container, "Delete Hero"))).toBe("IconButton")
    expect(partOf(button(container, "+ Add block"))).toBe("Button")
  })
})

describe("a money amount in a number input", () => {
  // The schema engine writes { currency: true, step: "0.01" } as the options of a money field.
  const MONEY = testField({ name: "price", label: "Price", widget: "number", options: { currency: true, step: "0.01" } })

  it("steps by a cent, shows a display-only currency sign, and says the amount is stored as a decimal", async () => {
    const { container } = await showInput(<InputForWidget {...inputProps(MONEY, 12.5)} />)
    const box = elementOf(container, "input[type=number]", HTMLInputElement)
    expect(box.step).toBe("0.01")
    expect(box.value).toBe("12.5")
    expect(container.textContent).toContain("$")
    expect(container.textContent).toContain("Stored as decimal")
  })

  it("is a plain number box without the currency option", async () => {
    const { container } = await showInput(<InputForWidget {...inputProps(testField({ name: "n", widget: "number" }), 3)} />)
    expect(container.textContent).not.toContain("$")
    expect(elementOf(container, "input[type=number]", HTMLInputElement).step).toBe("")
  })
})
