import { describe, expect, it } from "vitest"
import { EmailRenderError, renderEmail, type RenderOptions } from "../src/email/index.js"

const options: RenderOptions = {
  tags: ["name", "id"],
  values: { name: "Sam <b>\"O'Neil\"</b> {{secret}}", id: "42/a b", secret: "never sent" },
  pictureUrl: () => null,
}
const button = (link: string): unknown => ({ blocks: [{ type: "button", data: { label: "Open", link } }] })
const heading = { blocks: [{ type: "heading", data: { text: "Hi {{name}}\nBye" } }] }

/** The kind and detail of the refusal, or what came out instead. */
function refusal(design: unknown): string {
  try {
    return renderEmail(design, options).html
  } catch (error) {
    return error instanceof EmailRenderError ? `${error.kind} ${error.detail}` : String(error)
  }
}

describe("renderEmail", () => {
  it("keeps a hostile value as plain words and fills merge tags once", () => {
    const { html } = renderEmail(heading, options)
    expect(html).toContain("Hi Sam &lt;b&gt;&quot;O&#39;Neil&quot;&lt;/b&gt; {{secret}}<br>Bye")
    expect(html).not.toContain("never sent")
    expect(html).not.toContain("data-supatype")
  })

  it("names an unknown merge tag", () => {
    expect(refusal({ subject: "{{ secret }}" })).toBe("unknown_merge_tag secret")
  })

  it("encodes a merge tag inside a link address", () => {
    expect(renderEmail(button("https://example.com/b/{{id}}"), options).html).toContain('href="https://example.com/b/42%2Fa%20b"')
  })

  it.each(["javascript:alert(1)", "data:text/html,x", "//example.com", "{{name}}", "https://{{name}}", "https://example.com{{name}}", "mailto:{{name}}", "mailto:?to={{name}}", ""])(
    "refuses the link %j",
    (link) => {
      expect(refusal(button(link))).toBe(`bad_link ${link}`)
    },
  )

  it("removes line breaks and control characters from the subject", () => {
    expect(renderEmail({ subject: "a\r\nBcc: x\u0000\u2028{{name}}" }, { ...options, values: { name: "y\nz" } }).subject).toBe("a Bcc: x y z")
  })

  it("in editing mode marks the blocks and leaves merge tags as typed", () => {
    const { html, subject } = renderEmail({ subject: "For {{nobody}}", ...heading }, { ...options, editing: true })
    expect(subject).toBe("For {{nobody}}")
    expect(html).toContain('data-supatype-blocks="blocks"')
    expect(html).toContain('<table data-supatype-block="0" data-supatype-block-type="Heading"')
    expect(html).toContain('data-supatype-field="text"')
    expect(html).toContain("Hi {{name}}\nBye")
  })

  it("never reads an inherited property as a value", () => {
    expect(renderEmail({ subject: "[{{constructor}}]" }, { tags: ["constructor"], values: {}, pictureUrl: () => null }).subject).toBe("[]")
  })
})

describe("the subject in the page title", () => {
  it("is not read for merge tags a second time", () => {
    const { html, subject } = renderEmail({ subject: "Hello {{name}}" }, options)
    expect(subject).toContain("{{secret}}")
    expect(html).toContain("<title>Hello Sam &lt;b&gt;&quot;O&#39;Neil&quot;&lt;/b&gt; {{secret}}</title>")
  })
})

describe("a block setting named like an email setting", () => {
  it("keeps its own value", () => {
    const logo = { type: "logo", data: { image: { bucket: "images", path: "l.png" }, width: 120, background: "#000000" } }
    const { html } = renderEmail({ settings: { width: 640 }, blocks: [logo] }, { ...options, pictureUrl: () => "https://example.com/l.png" })
    expect(html).toContain('width="120"')
  })
})

describe("a picture setting that names no picture", () => {
  it.each(["logo.png", { path: "a.png" }, { bucket: "images", path: "gone.png" }])("draws no image tag for %j", (image) => {
    expect(renderEmail({ blocks: [{ type: "picture", data: { image } }] }, options).html).not.toContain("<img")
  })
})

describe("long runs of space", () => {
  it("are trimmed in time that grows with their length", () => {
    const spaced = `a${" ".repeat(200_000)}b`
    const design = { subject: "x", blocks: [{ type: "text", data: { text: spaced } }, { type: "button", data: { label: "l", link: `https://example.com/{{${spaced}}}` } }] }
    const started = Date.now()
    expect(refusal(design)).toContain("bad_link")
    expect(Date.now() - started).toBeLessThan(2000)
  })
})
