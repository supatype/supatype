// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import React from "react"
import * as studio from "../src/index.js"
import { act, isolateEachTest, mount } from "./support.js"

/** The scroll area a chat uses. That a log's entries are followed and counted is in realtime-stream-follow.test.tsx. */

isolateEachTest()

function area(container: Element): HTMLElement {
  const el = container.querySelector<HTMLElement>("[data-follow-scroller]")
  if (el === null) throw new Error("no scroll area")
  Object.defineProperties(el, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 200, configurable: true } })
  return el
}

describe("FollowScroll", () => {
  it("leaves a reader who scrolled up where they are, until they send something themselves", async () => {
    let grow: (step: { entries: string[]; sent: number }) => void = () => undefined
    function Host(): React.ReactElement {
      const [{ entries, sent }, set] = React.useState({ entries: ["1"], sent: 1 })
      grow = set
      return <studio.FollowScroll entries={entries} returnOn={sent}>x</studio.FollowScroll>
    }
    const { container } = await mount(<Host />)
    const el = area(container)
    await act(() => { el.scrollTop = 100; el.dispatchEvent(new Event("scroll")) })
    await act(() => { grow({ entries: ["2", "1"], sent: 1 }) })
    expect(el.scrollTop).toBe(100)
    expect(container.querySelector("button")?.textContent).toBe("Jump to latest")
    await act(() => { grow({ entries: ["3", "2", "1"], sent: 2 }) })
    expect(el.scrollTop).toBe(1000)
    expect(container.querySelector("button")).toBeNull()
  })
})
