// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { StudioCore } from "../src/StudioCore.js"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { PlatformCtx } from "../src/hooks/usePlatform.js"
import { StaticSiteCtx, type StaticSiteHost } from "../src/lib/static-site-host.js"
import { Integrations } from "../src/views/Integrations.js"
import {
  act, advance, button, elementOf, findButton, isolateEachTest, mount, settle, testClient, testConfig, unmount, type Mounted,
} from "./support.js"

/** The Integrations page: one key per outside service, pasted in, checked, replaced or disconnected. */

isolateEachTest("setInterval", "clearInterval")

const CLIENT = testClient({ url: "http://localhost:8000/studio/proxy", token: "token" })
const KEY = "rk_test_pasted_key_123"
const SECRET = "whsec_pasted_secret_456"
const EVENTS_URL = "https://shop.example.com/events/v1/stripe"
const PAST = "2000-01-01T00:00:00Z"
const FUTURE = "2999-01-01T00:00:00Z"

const DISPLAY = {
  title: "Stripe",
  summary: "Copies your payments into the project.",
  keyName: "restricted key",
  keyUrl: "https://dashboard.stripe.com/apikeys",
  steps: ["Open the keys page.", "Create a restricted key."],
  permissions: [{ name: "Charges", level: "Read" }],
  listen: "stripe listen --forward-to {eventsUrl}",
}

const NEW = {
  integration: "stripe",
  connected: false,
  display: DISPLAY,
  encryptionOn: true,
  eventsUrl: EVENTS_URL,
  eventsReachable: true,
  eventSecret: "none",
}

const LIVE = {
  ...NEW,
  connected: true,
  eventSecret: "connection",
  connectedBy: "user-7",
  connectedAt: "2026-12-30T10:11:12Z",
  details: { badge: "test", facts: [{ label: "Account", value: "Acme Ltd" }], notices: ["Payouts are not copied."] },
  catchUp: { status: "due", nextAt: FUTURE, completedAt: "2026-12-31T08:00:00Z" },
}

interface Call { method: string; path: string; body: string }

interface Server {
  calls: Call[]
  /** How many times the list has been read. */
  reads: () => number
  /** What the list answers from now on. */
  list: (...connections: object[]) => void
}

type Change = (call: Call) => Response | Promise<Response>

const requestUrl = (input: RequestInfo | URL): URL => new URL(input instanceof Request ? input.url : String(input))

function serve(connections: object[], change: Change = () => Response.json(LIVE), listing?: () => Response): Server {
  const calls: Call[] = []
  let current = connections
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const { pathname, search } = requestUrl(input)
    if (pathname.endsWith("/studio-members")) return Response.json({ members: [{ userId: "user-7", email: "ada@example.com", role: "admin" }] })
    if (pathname.endsWith("/studio-roles")) return Response.json({ roles: [] })
    const call = { method: init?.method ?? "GET", path: `${pathname.replace("/studio/proxy", "")}${search}`, body: typeof init?.body === "string" ? init.body : "" }
    calls.push(call)
    if (call.method !== "GET") return change(call)
    return listing?.() ?? Response.json({ connections: current })
  })
  return {
    calls,
    reads: () => calls.filter((call) => call.method === "GET").length,
    list: (...next) => { current = next },
  }
}

/** Opens the page, inside whatever else a test says surrounds it. */
async function open(around: (page: React.ReactElement) => React.ReactElement = (page) => page): Promise<Mounted> {
  const view = await mount(
    <MemoryRouter>
      {around(<AdminClientContext.Provider value={CLIENT}><Integrations /></AdminClientContext.Provider>)}
    </MemoryRouter>,
  )
  await settle()
  return view
}

const text = (container: HTMLElement): string => container.textContent ?? ""
const keyBox = (container: HTMLElement): HTMLInputElement => elementOf(container, "#stripe-key", HTMLInputElement)
const secretBox = (container: HTMLElement): HTMLInputElement => elementOf(container, "#stripe-event-secret", HTMLInputElement)

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value)
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
}

async function press(scope: ParentNode, label: string): Promise<void> {
  await act(() => { button(scope, label).click() })
  await settle()
}

const refused = (status: number, code: string, message: string): Change => () => Response.json({ code, message }, { status })

describe("an integration that is not connected", () => {
  it("shows the steps, the key page, the permissions and a labelled password field", async () => {
    const server = serve([NEW])
    const { container } = await open()
    expect(server.calls[0]).toMatchObject({ method: "GET", path: "/integrations/v1/connections" })
    for (const words of ["Stripe", DISPLAY.summary, "Create a restricted key.", "Charges", "Read"]) expect(text(container)).toContain(words)
    const link = elementOf(container, "a", HTMLAnchorElement)
    expect(link.href).toBe(DISPLAY.keyUrl)
    expect(link.target).toBe("_blank")
    expect(link.rel).toBe("noopener noreferrer")
    expect(container.querySelector('label[for="stripe-key"]')?.textContent).toBe("restricted key")
    expect(keyBox(container).type).toBe("password")
    expect(button(container, "Connect").disabled).toBe(true)
    expect(container.querySelector("#stripe-event-secret")).toBeNull()
    expect(text(container)).not.toContain("refused until a secret is set")
  })

  it.each(["http://dashboard.example.com", "javascript:alert(1)", "not a url"])("does not link to %s", async (keyUrl) => {
    serve([{ ...NEW, display: { ...DISPLAY, keyUrl } }])
    const { container } = await open()
    expect(container.querySelector("a")).toBeNull()
    expect(keyBox(container)).toBeDefined()
  })

  it("sends the key once, says it takes a few seconds, then shows the connection without the key", async () => {
    let answer: (res: Response) => void = () => {}
    const server = serve([NEW], () => new Promise<Response>((resolve) => { answer = resolve }))
    const { container } = await open()
    await type(keyBox(container), `  ${KEY}  `)
    await press(container, "Connect")
    expect(button(container, "Connecting…").disabled).toBe(true)
    expect(container.querySelector('[role="status"]')?.textContent).toContain("a few seconds")
    server.list(LIVE)
    await act(() => answer(Response.json(LIVE)))
    await settle()
    const put = server.calls.filter((call) => call.method === "PUT")
    expect(put).toEqual([{ method: "PUT", path: "/integrations/v1/connections/stripe", body: JSON.stringify({ key: KEY }) }])
    expect(text(container)).toContain("Acme Ltd")
    expect(container.querySelector('input[type="password"]')).toBeNull()
    expect(document.body.innerHTML).not.toContain(KEY)
  })

  it("shows the server's message as it is and keeps the key to try again", async () => {
    const message = "This key cannot read charges. Give it Read on Charges."
    serve([NEW], refused(422, "key_refused", message))
    const { container } = await open()
    await type(keyBox(container), KEY)
    await press(container, "Connect")
    // Beside the button that was pressed: the top of the card can be a screen away.
    expect(container.querySelector('form [data-ui="error-banner-message"]')?.textContent).toBe(message)
    expect(keyBox(container).value).toBe(KEY)
    expect(button(container, "Connect").disabled).toBe(false)
  })

  it("offers no key field while database encryption is off", async () => {
    serve([{ ...NEW, encryptionOn: false }])
    const { container } = await open()
    expect(container.querySelector("input")).toBeNull()
    expect(text(container)).toContain("until database encryption is on")
    expect(text(container)).toContain("supatype keys encryption --enable")
  })

  it("shows a laptop the command to pass messages on, and sends the secret it prints", async () => {
    const server = serve([{ ...NEW, eventsReachable: false, eventsUrl: "http://localhost:8000/events" }])
    const { container } = await open()
    expect(text(container)).toContain("cannot send messages to this project's address")
    expect(text(container)).toContain("stripe listen --forward-to http://localhost:8000/events")
    expect(findButton(container, "Copy command")).toBeDefined()
    expect(secretBox(container).type).toBe("password")
    await type(keyBox(container), KEY)
    await type(secretBox(container), SECRET)
    await press(container, "Connect")
    expect(server.calls.find((call) => call.method === "PUT")?.body).toBe(JSON.stringify({ key: KEY, eventSecret: SECRET }))
  })
})

describe("a connected integration", () => {
  it("shows the badge, facts, notices, who connected it and the checks", async () => {
    serve([LIVE])
    const { container } = await open()
    expect(container.querySelector('[data-ui="badge"]')?.textContent).toBe("test")
    for (const words of ["Account", "Acme Ltd", "Payouts are not copied.", "Connected by ada@example.com on 2026-12-30 10:11:12 UTC.", "Last check finished 2026-12-31 08:00:00 UTC.", "Next check 2999-01-01 00:00:00 UTC."]) {
      expect(text(container)).toContain(words)
    }
    expect(container.querySelector("input")).toBeNull()
  })

  it("says a check that is due is about to start, not that it is next at a time gone by", async () => {
    serve([{ ...LIVE, catchUp: { status: "due", nextAt: PAST } }])
    const { container } = await open()
    expect(text(container)).toContain("It starts in a moment.")
    expect(text(container)).not.toContain("Next check")
  })

  it("leaves out someone it does not know, and shows the last check's problem", async () => {
    serve([{ ...LIVE, connectedBy: "gone", catchUp: { ...LIVE.catchUp, status: "failed", lastError: "The service was busy." } }])
    const { container } = await open()
    expect(text(container)).toContain("Connected on 2026-12-30")
    expect(text(container)).not.toContain("gone")
    expect(text(container)).toContain("The last check had a problem: The service was busy.")
    expect(text(container)).not.toContain("Next check")
  })

  it.each([
    ["details", { details: { badge: 3, facts: "no" } }],
    ["facts", { details: { badge: "test", facts: [{ label: "Account" }] } }],
    ["display", { display: { title: "Stripe", steps: [1] } }],
  ])("drops malformed %s and still draws the card", async (_name, over) => {
    serve([{ ...LIVE, ...over }])
    const { container } = await open()
    expect(button(container, "Disconnect")).toBeDefined()
    expect(container.querySelector('[data-ui="error-banner"]')).toBeNull()
    if ("details" in over) expect(container.querySelector('[data-ui="badge"]')).toBeNull()
    else expect(container.querySelector("h2")?.textContent).toBe("stripe")
  })

  it("asks the server to check now", async () => {
    const server = serve([LIVE])
    const { container } = await open()
    await press(container, "Check now")
    expect(server.calls.find((call) => call.method === "POST")?.path).toBe("/integrations/v1/connections/stripe/catch-up")
  })

  it("replaces the key, saying the old one keeps working, and closes the form", async () => {
    const server = serve([LIVE])
    const { container } = await open()
    await press(container, "Replace key")
    expect(text(container)).toContain("The old key keeps working until the new one is accepted.")
    await type(keyBox(container), KEY)
    await press(container, "Save new key")
    expect(server.calls.find((call) => call.method === "PUT")?.body).toBe(JSON.stringify({ key: KEY }))
    expect(container.querySelector("#stripe-key")).toBeNull()
    expect(document.body.innerHTML).not.toContain(KEY)
  })

  it("says what is lost before the key is replaced or disconnected, when something is", async () => {
    const lost = "Subscribers lose access."
    serve([{ ...LIVE, details: { ...LIVE.details, beforeLeaving: lost } }])
    const { container } = await open()
    expect(text(container)).not.toContain(lost)
    await press(container, "Replace key")
    expect(text(container)).toContain(lost)
    await press(container, "Cancel")
    expect(text(container)).not.toContain(lost)
    await press(container, "Disconnect")
    expect(text(document.body)).toContain(lost)
  })

  it("forgets what was typed when the replace form is cancelled", async () => {
    serve([LIVE])
    const { container } = await open()
    await press(container, "Replace key")
    await type(keyBox(container), KEY)
    await press(container, "Cancel")
    await press(container, "Replace key")
    expect(keyBox(container).value).toBe("")
  })

  it("disconnects only after asking", async () => {
    const server = serve([LIVE], () => Response.json(NEW))
    const { container } = await open()
    await press(container, "Disconnect")
    expect(document.body.textContent).toContain("Records already copied stay.")
    expect(document.body.textContent).toContain("no longer followed")
    expect(server.calls.filter((call) => call.method === "DELETE")).toEqual([])
    server.list(NEW)
    await press(elementOf(document.body, '[role="alertdialog"]', HTMLElement), "Disconnect")
    expect(server.calls.filter((call) => call.method === "DELETE")).toHaveLength(1)
    expect(keyBox(container).value).toBe("")
  })

  it("shows a refused change in the server's words", async () => {
    const message = "Nothing is connected any more. Reload to see how it stands."
    serve([LIVE], refused(409, "no_connection", message))
    const { container } = await open()
    await press(container, "Check now")
    expect(container.querySelector('[data-ui="error-banner-message"]')?.textContent).toBe(message)
  })

  it("warns that messages are refused without a secret", async () => {
    serve([{ ...LIVE, eventSecret: "none" }])
    const { container } = await open()
    expect(text(container)).toContain("refused until a secret is set")
    expect(container.querySelector("input")).toBeNull()
  })

  it("puts the command and both boxes on a laptop's card, and empties them once saved", async () => {
    const laptop = { ...LIVE, eventSecret: "none", eventsReachable: false }
    serve([laptop], () => Response.json(laptop))
    const { container } = await open()
    expect(text(container)).toContain("Replace key form below")
    expect(text(container)).toContain(`stripe listen --forward-to ${EVENTS_URL}`)
    await type(keyBox(container), KEY)
    await type(secretBox(container), SECRET)
    await press(container, "Save new key")
    expect(keyBox(container).value).toBe("")
    expect(secretBox(container).value).toBe("")
    expect(document.body.innerHTML).not.toContain(KEY)
    expect(document.body.innerHTML).not.toContain(SECRET)
  })
})

describe("the address people are sent back to", () => {
  const SITE = "https://shop.example.com"
  const ASKS = { ...NEW, asksSiteAddress: true }
  const HELD = { ...LIVE, asksSiteAddress: true, siteAddress: SITE }
  const siteBox = (container: HTMLElement): HTMLInputElement => elementOf(container, "#stripe-site-address", HTMLInputElement)
  const puts = (server: Server): Call[] => server.calls.filter((call) => call.method === "PUT")

  function hostedAt(address: string, serving = true): StaticSiteHost {
    const site = { address, mode: "static" as const, staticDir: null, upstream: null, serving, fileCount: 1, totalBytes: 1 }
    return {
      useOverview: () => ({ data: site, loading: false, error: null }),
      useSettings: () => ({ data: null, loading: false, error: null }),
    }
  }

  async function openHosted(host: StaticSiteHost, environment?: string): Promise<HTMLElement> {
    const { container } = await open((page) => (
      <PlatformCtx.Provider value={{ platformUrl: undefined, projectRef: undefined, environment }}>
        <StaticSiteCtx.Provider value={host}>{page}</StaticSiteCtx.Provider>
      </PlatformCtx.Provider>
    ))
    return container
  }

  it("is asked for with the key, and nothing is sent without it", async () => {
    const server = serve([ASKS], () => Response.json(HELD))
    const { container } = await open()
    expect(container.querySelector('label[for="stripe-site-address"]')?.textContent).toBe("Your site address")
    expect(siteBox(container).value).toBe("")
    await type(keyBox(container), KEY)
    expect(button(container, "Connect").disabled).toBe(true)
    await type(siteBox(container), ` ${SITE} `)
    await press(container, "Connect")
    expect(puts(server).map((call) => call.body)).toEqual([JSON.stringify({ key: KEY, siteAddress: SITE })])
  })

  it("starts as the site this project hosts, and can be another", async () => {
    const server = serve([ASKS], () => Response.json(HELD))
    const container = await openHosted(hostedAt("https://hosted.example.com"), "production")
    expect(siteBox(container).value).toBe("https://hosted.example.com")
    await type(siteBox(container), "")
    expect(siteBox(container).value).toBe("")
    await type(siteBox(container), SITE)
    await type(keyBox(container), KEY)
    await press(container, "Connect")
    expect(puts(server)[0]?.body).toBe(JSON.stringify({ key: KEY, siteAddress: SITE }))
  })

  it.each([
    ["on staging, where the host describes production's site", hostedAt("https://hosted.example.com"), "staging"],
    ["when the host serves no site", hostedAt("https://hosted.example.com", false), undefined],
  ])("starts empty %s", async (_name, host, environment) => {
    serve([ASKS])
    expect(siteBox(await openHosted(host, environment)).value).toBe("")
  })

  it.each([
    ["it is not asked for", { ...ASKS, asksSiteAddress: undefined }],
    ["one is already kept", HELD],
  ])("does not look the hosted site up when %s", async (_name, connection) => {
    serve([connection])
    const host = hostedAt("https://hosted.example.com")
    const lookup = vi.spyOn(host, "useOverview")
    await openHosted(host, "production")
    expect(lookup).not.toHaveBeenCalled()
  })

  it("is shown once connected and changed on its own, without the key", async () => {
    const moved = "https://new.example.com"
    const server = serve([HELD], () => Response.json({ ...HELD, siteAddress: moved }))
    const { container } = await open()
    expect(text(container)).toContain(SITE)
    expect(container.querySelector("input")).toBeNull()
    await press(container, "Change")
    expect(siteBox(container).value).toBe(SITE)
    await type(siteBox(container), moved)
    server.list({ ...HELD, siteAddress: moved })
    await press(container, "Save address")
    expect(puts(server)).toEqual([{ method: "PUT", path: "/integrations/v1/connections/stripe/site-address", body: JSON.stringify({ siteAddress: moved }) }])
    expect(container.querySelector("input")).toBeNull()
    expect(text(container)).toContain(moved)
  })

  it("stays open with what was typed when it is refused", async () => {
    const message = "That does not look like the address of a site."
    serve([HELD], refused(400, "bad_site_address", message))
    const { container } = await open()
    await press(container, "Change")
    await type(siteBox(container), "shop")
    await press(container, "Save address")
    expect(container.querySelector('[data-ui="error-banner-message"]')?.textContent).toBe(message)
    expect(siteBox(container).value).toBe("shop")
  })

  it("is not asked for again with a key that replaces another", async () => {
    const server = serve([HELD], () => Response.json(HELD))
    const { container } = await open()
    await press(container, "Replace key")
    expect(container.querySelector("#stripe-site-address")).toBeNull()
    await type(keyBox(container), KEY)
    await press(container, "Save new key")
    expect(puts(server)[0]?.body).toBe(JSON.stringify({ key: KEY }))
  })

  it("is asked for on a connection that has none yet", async () => {
    serve([{ ...LIVE, asksSiteAddress: true }])
    const { container } = await open()
    expect(siteBox(container).value).toBe("")
    expect(button(container, "Save address").disabled).toBe(true)
  })
})

describe("an old address the service still holds", () => {
  const LEFT = "The old address could not be removed at the service."

  it("stays on screen after a disconnect, through later reads, until dismissed", async () => {
    const server = serve([LIVE], () => Response.json({ ...NEW, leftover: true }))
    const { container } = await open()
    await press(container, "Disconnect")
    server.list(NEW)
    await press(elementOf(document.body, '[role="alertdialog"]', HTMLElement), "Disconnect")
    await advance(10_000)
    expect(text(container)).toContain(LEFT)
    expect(text(container)).toContain(EVENTS_URL)
    await press(container, "Dismiss")
    expect(text(container)).not.toContain(LEFT)
  })

  it("is gone at the next action, even one that is refused", async () => {
    serve([LIVE], (call) =>
      call.method === "PUT" ? Response.json({ ...LIVE, leftover: true }) : Response.json({ code: "internal_error", message: "No." }, { status: 500 }))
    const { container } = await open()
    await press(container, "Replace key")
    await type(keyBox(container), KEY)
    await press(container, "Save new key")
    expect(text(container)).toContain(LEFT)
    await press(container, "Check now")
    expect(text(container)).not.toContain(LEFT)
  })

  it("is shown after a replace, and gone at the next action", async () => {
    serve([LIVE], (call) => Response.json(call.method === "PUT" ? { ...LIVE, leftover: true } : LIVE))
    const { container } = await open()
    await press(container, "Replace key")
    await type(keyBox(container), KEY)
    await press(container, "Save new key")
    expect(text(container)).toContain(LEFT)
    await press(container, "Check now")
    expect(text(container)).not.toContain(LEFT)
  })
})

describe("reading again while a check runs", () => {
  it.each([
    ["is running", { status: "running", nextAt: PAST, completedAt: PAST }],
    ["has not finished the first copy", { status: "due", nextAt: FUTURE }],
    ["is about to run", { status: "due", nextAt: PAST, completedAt: PAST }],
  ])("keeps reading while one %s, and stops when it is done", async (_name, catchUp) => {
    const server = serve([{ ...LIVE, catchUp }])
    await open()
    const before = server.reads()
    await advance(3000)
    expect(server.reads()).toBeGreaterThan(before)
    server.list(LIVE)
    await advance(3000)
    const done = server.reads()
    await advance(3000)
    expect(server.reads()).toBe(done)
  })

  it.each([
    ["is waiting for its turn", LIVE],
    ["failed", { ...LIVE, catchUp: { status: "failed", nextAt: PAST } }],
    ["is not connected", NEW],
  ])("does not keep reading when it %s", async (_name, connection) => {
    const server = serve([connection])
    await open()
    await advance(3000)
    expect(server.reads()).toBe(1)
  })

  it("starts once Check now has asked, and stops when the page is left", async () => {
    const asked = { ...LIVE, catchUp: { ...LIVE.catchUp, nextAt: PAST } }
    const server = serve([LIVE], () => Response.json(asked))
    const view = await open()
    server.list(asked)
    await press(view.container, "Check now")
    const before = server.reads()
    await advance(3000)
    expect(server.reads()).toBeGreaterThan(before)
    unmount(view)
    const left = server.reads()
    await advance(3000)
    expect(server.reads()).toBe(left)
  })
})

describe("the list", () => {
  it("says there is nothing to connect", async () => {
    serve([])
    const { container } = await open()
    expect(text(container)).toContain("No integration in this project takes a key.")
    expect(text(container)).toContain("integrations/ folder")
  })

  it("says an older server needs updating, not that there is nothing", async () => {
    serve([], undefined, () => new Response("404 page not found", { status: 404 }))
    const { container } = await open()
    expect(text(container)).toContain("server needs updating")
    expect(text(container)).not.toContain("takes a key")
  })

  it("shows another refusal in the server's words, with a retry", async () => {
    serve([], undefined, () => Response.json({ code: "internal_error", message: "The connection could not be read." }, { status: 500 }))
    const { container } = await open()
    expect(container.querySelector('[data-ui="error-banner-message"]')?.textContent).toBe("The connection could not be read.")
    expect(findButton(container, "Retry")).toBeDefined()
  })
})

describe("the integrations route", () => {
  async function studioAs(role: string, permissions: Record<string, boolean>): Promise<HTMLElement> {
    serve([NEW])
    const answer = globalThis.fetch
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      requestUrl(input).pathname.endsWith("/studio/auth/verify")
        ? Promise.resolve(Response.json({ role, sub: "u1", permissions }))
        : answer(input, init))
    const { container } = await mount(
      <MemoryRouter initialEntries={["/integrations"]}>
        <StudioCore config={testConfig()} client={CLIENT} />
      </MemoryRouter>,
    )
    await settle()
    return container
  }

  it("is the page for someone who administers the project", async () => {
    const container = await studioAs("admin", { administer: true })
    expect(container.querySelector("main")?.textContent).toContain("restricted key")
  })

  it("is refused to anyone else", async () => {
    const container = await studioAs("viewer", {})
    expect(container.querySelector("main")?.textContent).toContain("connect outside services")
    expect(container.querySelector("main input")).toBeNull()
  })
})
