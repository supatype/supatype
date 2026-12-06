// @vitest-environment jsdom
import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AutoButton, type AutoButtonProps } from "../../src/auto/table/AutoButton.js"
import { USER_TOKEN, button, click, isolateEachTest, refusal, settle, type Answer } from "./support.js"
import { alertText, show } from "./table-support.js"
import { probeParts } from "./probe-parts.js"

/** One mutation or one function call behind a button, with its busy and error states. */

isolateEachTest()

/** A server that holds each answer until the test lets it go. */
function held(match: (path: string) => boolean): { rule: Answer; release: (response: Response) => void } {
  const waiting: ((r: Response) => void)[] = []
  const rule: Answer = ({ url }) => (match(url.pathname) ? new Promise<Response>((resolve) => { waiting.push(resolve) }) : null)
  return { rule, release: (response) => { waiting.shift()?.(response) } }
}

const archive: AutoButtonProps["action"] = { kind: "mutation", table: "posts", operation: "update", data: { status: "archived" }, options: { filter: { id: 7 } } }

describe("AutoButton running a mutation", () => {
  it("sends the write as the signed-in person, and says when it is done", async () => {
    const onDone = vi.fn()
    const { container, sent } = await show(<AutoButton action={archive} onDone={onDone}>Archive</AutoButton>)
    await click(button(container, "Archive"))
    const write = sent.find((r) => r.method === "PATCH")
    expect(write?.url.pathname).toBe("/rest/v1/posts")
    expect(write?.url.searchParams.get("id")).toBe("eq.7")
    expect(write?.body).toEqual({ status: "archived" })
    expect(write?.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("is busy while the write is in flight, and takes a second press as nothing", async () => {
    const hold = held((p) => p === "/rest/v1/posts")
    const { container, sent } = await show(<AutoButton action={archive}>Archive</AutoButton>, { rules: [hold.rule] })
    await click(button(container, "Archive"))
    expect(button(container, "Archive").disabled).toBe(true)
    expect(button(container, "Archive").getAttribute("aria-busy")).toBe("true")
    await click(button(container, "Archive"))
    expect(sent.filter((r) => r.method === "PATCH")).toHaveLength(1)
    hold.release(new Response(null, { status: 204 }))
    await settle()
    expect(button(container, "Archive").disabled).toBe(false)
  })

  it("says why in the server's words when the rules refuse it, and is not done", async () => {
    const onDone = vi.fn()
    const { container } = await show(<AutoButton action={archive} onDone={onDone}>Archive</AutoButton>, { rules: [() => refusal(403, "permission denied for table posts")] })
    await click(button(container, "Archive"))
    expect(alertText(container)).toBe("permission denied for table posts")
    expect(onDone).not.toHaveBeenCalled()
    expect(button(container, "Archive").disabled).toBe(false)
  })

  it("clears the message when it is pressed again", async () => {
    let refuse = true
    const { container } = await show(<AutoButton action={archive}>Archive</AutoButton>, { rules: [() => (refuse ? refusal() : new Response(null, { status: 204 }))] })
    await click(button(container, "Archive"))
    expect(alertText(container)).not.toBeNull()
    refuse = false
    await click(button(container, "Archive"))
    expect(alertText(container)).toBeNull()
  })
})

describe("AutoButton drawn with another set of parts", () => {
  it("holds the button and the message it shows in one frame, so a set can lay them out together", async () => {
    const { container } = await show(<AutoButton action={archive}>Archive</AutoButton>, { parts: probeParts, rules: [() => refusal(403, "permission denied")] })
    await click(container.querySelector<HTMLElement>("[data-swapped=Button]")!)
    const frames = Array.from(container.querySelectorAll("[data-swapped=Surface]"))
    expect(frames).toHaveLength(1)
    expect(frames[0]?.querySelector("[data-swapped=Button]")).not.toBeNull()
    expect(frames[0]?.querySelector("[role=alert]")?.textContent).toBe("permission denied")
  })
})

describe("AutoButton calling a function", () => {
  const call: AutoButtonProps["action"] = { kind: "function", name: "send-digest", body: { to: "all" } }

  it("calls it as the signed-in person with the body, and hands on what it answered", async () => {
    const onDone = vi.fn()
    const { container, sent } = await show(<AutoButton action={call} onDone={onDone}>Send</AutoButton>, { rules: [() => Response.json({ sent: 3 })] })
    await click(button(container, "Send"))
    const request = sent.find((r) => r.url.pathname.includes("send-digest"))
    expect(request?.method).toBe("POST")
    expect(request?.body).toEqual({ to: "all" })
    expect(request?.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(onDone).toHaveBeenCalledWith({ sent: 3 })
  })

  it("says why when the function refuses", async () => {
    const { container } = await show(<AutoButton action={call}>Send</AutoButton>, { rules: [() => refusal(403, "not allowed to send")] })
    await click(button(container, "Send"))
    expect(alertText(container)).toContain("not allowed to send")
  })

  it("is busy while the call is in flight", async () => {
    const hold = held((p) => p.includes("send-digest"))
    const { container } = await show(<AutoButton action={call}>Send</AutoButton>, { rules: [hold.rule] })
    await click(button(container, "Send"))
    expect(button(container, "Send").disabled).toBe(true)
    hold.release(Response.json({}))
  })
})
