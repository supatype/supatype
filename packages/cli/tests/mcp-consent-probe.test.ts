import { describe, expect, it } from "vitest"
import { consentPageWarning } from "../src/mcp-consent-probe.js"

const URL_ = "https://app.acme.com/oauth/consent"

type Call = { method: string; url: string }

/** A fetch that answers each method with the status given for it, and records what was asked. */
function answering(statuses: Record<string, number>, calls: Call[] = []): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const method = init?.method ?? "GET"
    calls.push({ method, url: String(input) })
    return new Response(null, { status: statuses[method] ?? 200 })
  }) as typeof fetch
}

describe("consentPageWarning", () => {
  it("warns when the page answers 404", async () => {
    const warning = await consentPageWarning(URL_, answering({ HEAD: 404, GET: 404 }))
    expect(warning).toContain(URL_)
    expect(warning).toContain("404")
    expect(warning).toContain("mcp.app.consentUrl")
  })

  it("says nothing for a page that answers", async () => {
    expect(await consentPageWarning(URL_, answering({ HEAD: 200 }))).toBeUndefined()
    expect(await consentPageWarning(URL_, answering({ HEAD: 302 }))).toBeUndefined()
  })

  it("asks again with GET when HEAD is refused, and trusts the GET", async () => {
    const calls: Call[] = []
    expect(await consentPageWarning(URL_, answering({ HEAD: 405, GET: 200 }, calls))).toBeUndefined()
    expect(calls.map((call) => call.method)).toEqual(["HEAD", "GET"])
    expect(await consentPageWarning(URL_, answering({ HEAD: 405, GET: 404 }))).toContain("404")
  })

  it("does not warn, and does not throw, when the request fails", async () => {
    const refused = (async () => {
      throw new TypeError("fetch failed")
    }) as typeof fetch
    expect(await consentPageWarning(URL_, refused)).toBeUndefined()
  })

  it("gives up on a page that never answers", async () => {
    const hanging = ((_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))
      })) as typeof fetch
    expect(await consentPageWarning(URL_, hanging, 20)).toBeUndefined()
  })
})
