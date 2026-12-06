import React from "react"
import { describe, expect, it, vi } from "vitest"
import { AutoButton, type AutoButtonProps } from "../../src/auto/table/AutoButton.js"
import { USER_TOKEN, refusal, type Answer } from "./support.js"
import { buttonNamed, flush, hosts, isolateEachTable, press, show, textOf } from "./table-support.js"

/** One mutation or one function call behind a button, with its busy and error states. */

isolateEachTable()

/** A server that holds each answer until the test lets it go. */
function held(match: (path: string) => boolean): { rule: Answer; release: (response: Response) => void } {
  const waiting: ((r: Response) => void)[] = []
  const rule: Answer = ({ url }) => (match(url.pathname) ? new Promise<Response>((resolve) => { waiting.push(resolve) }) : null)
  return { rule, release: (response) => { waiting.shift()?.(response) } }
}

const archive: AutoButtonProps["action"] = { kind: "mutation", table: "posts", operation: "update", data: { status: "archived" }, options: { filter: { id: 7 } } }
const alertOf = (tree: Awaited<ReturnType<typeof show>>["tree"]): string | undefined =>
  hosts(tree, "div").find((d) => d.props["role"] === "alert")?.children.map((c) => (typeof c === "string" ? c : textOf(c))).join("")

describe("AutoButton running a mutation", () => {
  it("sends the write as the signed-in person, and says when it is done", async () => {
    const onDone = vi.fn()
    const { tree, sent } = await show(<AutoButton action={archive} onDone={onDone}>Archive</AutoButton>)
    await press(buttonNamed(tree, "Archive"))
    const write = sent.find((r) => r.method === "PATCH")
    expect(write?.url.pathname).toBe("/rest/v1/posts")
    expect(write?.url.searchParams.get("id")).toBe("eq.7")
    expect(write?.body).toEqual({ status: "archived" })
    expect(write?.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it("is busy while the write is in flight, and takes a second press as nothing", async () => {
    const hold = held((p) => p === "/rest/v1/posts")
    const { tree, sent } = await show(<AutoButton action={archive}>Archive</AutoButton>, { rules: [hold.rule] })
    await press(buttonNamed(tree, "Archive"))
    expect(buttonNamed(tree, "Archive").props["disabled"]).toBe(true)
    expect(buttonNamed(tree, "Archive").props["aria-busy"]).toBe(true)
    await press(buttonNamed(tree, "Archive"))
    expect(sent.filter((r) => r.method === "PATCH")).toHaveLength(1)
    hold.release(new Response(null, { status: 204 }))
    await flush()
    expect(buttonNamed(tree, "Archive").props["disabled"]).toBe(false)
  })

  it("says why in the server's words when the rules refuse it, and is not done", async () => {
    const onDone = vi.fn()
    const { tree } = await show(<AutoButton action={archive} onDone={onDone}>Archive</AutoButton>, { rules: [() => refusal(403, "permission denied for table posts")] })
    await press(buttonNamed(tree, "Archive"))
    expect(alertOf(tree)).toBe("permission denied for table posts")
    expect(onDone).not.toHaveBeenCalled()
    expect(buttonNamed(tree, "Archive").props["disabled"]).toBe(false)
  })

  it("clears the message when it is pressed again", async () => {
    let refuse = true
    const { tree } = await show(<AutoButton action={archive}>Archive</AutoButton>, { rules: [() => (refuse ? refusal() : new Response(null, { status: 204 }))] })
    await press(buttonNamed(tree, "Archive"))
    expect(alertOf(tree)).toBeDefined()
    refuse = false
    await press(buttonNamed(tree, "Archive"))
    expect(alertOf(tree)).toBeUndefined()
  })
})

describe("AutoButton calling a function", () => {
  const call: AutoButtonProps["action"] = { kind: "function", name: "send-digest", body: { to: "all" } }

  it("calls it as the signed-in person with the body, and hands on what it answered", async () => {
    const onDone = vi.fn()
    const { tree, sent } = await show(<AutoButton action={call} onDone={onDone}>Send</AutoButton>, { rules: [() => Response.json({ sent: 3 })] })
    await press(buttonNamed(tree, "Send"))
    const request = sent.find((r) => r.url.pathname.includes("send-digest"))
    expect(request?.method).toBe("POST")
    expect(request?.body).toEqual({ to: "all" })
    expect(request?.authorization).toBe(`Bearer ${USER_TOKEN}`)
    expect(onDone).toHaveBeenCalledWith({ sent: 3 })
  })

  it("says why when the function refuses", async () => {
    const { tree } = await show(<AutoButton action={call}>Send</AutoButton>, { rules: [() => refusal(403, "not allowed to send")] })
    await press(buttonNamed(tree, "Send"))
    expect(alertOf(tree)).toContain("not allowed to send")
  })

  it("is busy while the call is in flight", async () => {
    const hold = held((p) => p.includes("send-digest"))
    const { tree } = await show(<AutoButton action={call}>Send</AutoButton>, { rules: [hold.rule] })
    await press(buttonNamed(tree, "Send"))
    expect(buttonNamed(tree, "Send").props["disabled"]).toBe(true)
    hold.release(Response.json({}))
  })
})
