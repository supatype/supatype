// @vitest-environment jsdom
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SupatypeClient } from "@supatype/client"
import { AdminClientContext, useAdminClient } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { PlatformCtx, type PlatformContext } from "../src/hooks/usePlatform.js"
import { usePlatformApi, type PlatformApi } from "../src/hooks/usePlatformApi.js"
import { useSecretsFetch, type SecretsFetch } from "../src/hooks/useSecretsFetch.js"
import { functionsAdminFetch } from "../src/lib/functions-admin.js"
import { membershipRequest } from "../src/lib/membership-request.js"
import { isUnknown } from "../src/lib/json.js"
import { InvokeTab } from "../src/views/EdgeFunctions.js"
import { ScheduledJobs } from "../src/views/ScheduledJobs.js"
import { act, button, isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"

// Cloud's proxy and control plane act on production unless X-Supatype-Environment says otherwise.
// Only the SQL and metadata calls sent it, so on a staging Studio "Run now", a function's Invoke,
// secrets and every other raw fetch acted on production.

const HEADER = "X-Supatype-Environment"
const CLOUD_URL = "http://localhost/api/control-plane/projects/acme/proxy"

interface Sent { url: string; method: string; headers: Headers }

const sent: Sent[] = []

isolateEachTest()

beforeEach(() => {
  sent.length = 0
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    sent.push({ url: input, method: init?.method ?? "GET", headers: new Headers(init?.headers) })
    if (input.endsWith("/admin/v1/schedules")) {
      const job = { name: "poll", function: "poll-stock", everySeconds: 300, timeoutMs: 1000, next: null, last: null }
      return Response.json({ leader: true, jobs: [job] })
    }
    if (input.endsWith("/run")) return Response.json({ result: { outcome: "ok", trigger: "manual", at: "2026-12-12T10:02:00Z", durationMs: 1 } })
    return Response.json({ runs: [] })
  })
})

/** A Cloud Studio open on `environment`: its proxy client, cookie-authenticated, and the host's words. */
function cloud(environment: string): { client: SupatypeClient; platform: PlatformContext } {
  return {
    client: testClient({ url: CLOUD_URL }),
    platform: { platformUrl: "/api/control-plane", projectRef: "acme", environment },
  }
}

function selfHost(): { client: SupatypeClient; platform: PlatformContext } {
  return {
    client: testClient({ url: "http://localhost:8000/studio/proxy", token: "token" }),
    platform: { platformUrl: undefined, projectRef: undefined },
  }
}

async function show(host: { client: SupatypeClient; platform: PlatformContext }, child: React.ReactElement): Promise<HTMLElement> {
  const view = await mount(
    <MemoryRouter>
      <PlatformCtx.Provider value={host.platform}>
        <AdminConfigContext.Provider value={testConfig()}>
          <AdminClientContext.Provider value={host.client}>{child}</AdminClientContext.Provider>
        </AdminConfigContext.Provider>
      </PlatformCtx.Provider>
    </MemoryRouter>,
  )
  await settle()
  return view.container
}

async function press(container: HTMLElement, label: string): Promise<void> {
  await act(async () => { button(container, label).click() })
  await settle()
}

/** The request whose URL ends with `tail`, or a failure naming what was sent instead. */
function request(tail: string): Sent {
  const found = sent.find((r) => r.url.endsWith(tail))
  if (found === undefined) throw new Error(`nothing sent to ${tail}: ${sent.map((r) => r.url).join(", ")}`)
  return found
}

interface Probed { client: SupatypeClient; secrets: SecretsFetch; platform: PlatformApi }

/** The hooks the views reach the admin API and the control plane through. */
async function probe(host: { client: SupatypeClient; platform: PlatformContext }): Promise<() => Probed> {
  let probed: Probed | null = null
  function Probe(): null {
    probed = { client: useAdminClient(), secrets: useSecretsFetch({ kind: "shared" }), platform: usePlatformApi({ enabled: false }) }
    return null
  }
  await show(host, <Probe />)
  return () => {
    if (probed === null) throw new Error("the probe did not render")
    return probed
  }
}

describe("a staging Studio", () => {
  it("sends staging when a schedule is run", async () => {
    const container = await show(cloud("staging"), <ScheduledJobs />)
    await press(container, "Run now")
    expect(request("/admin/v1/schedules/poll/run").method).toBe("POST")
    expect(request("/admin/v1/schedules/poll/run").headers.get(HEADER)).toBe("staging")
    expect(request("/admin/v1/schedules").headers.get(HEADER)).toBe("staging")
  })

  it("sends staging when a function is invoked", async () => {
    const container = await show(cloud("staging"), <InvokeTab functionName="hello" clientUrl={CLOUD_URL} />)
    await press(container, "Invoke")
    expect(request("/functions/v1/hello").headers.get(HEADER)).toBe("staging")
  })

  it("sends staging to the admin API, the membership routes and the control plane", async () => {
    const probed = await probe(cloud("staging"))
    await functionsAdminFetch(probed().client, "/list")
    await membershipRequest(probed().client, "/studio-members", isUnknown)
    await probed().secrets("", { method: "POST", body: "{}" })
    const platform = probed().platform
    if (platform.state !== "ready") throw new Error("no control plane")
    await platform.fetch("realtime/broadcast", { method: "POST" })
    expect(sent.map((r) => r.headers.get(HEADER))).toEqual(["staging", "staging", "staging", "staging"])
  })
})

describe("a self-host Studio", () => {
  it("runs a schedule and invokes a function with the headers it sent before", async () => {
    const host = selfHost()
    await press(await show(host, <ScheduledJobs />), "Run now")
    await press(await show(host, <InvokeTab functionName="hello" clientUrl="http://localhost:8000" />), "Invoke")
    const names = (tail: string): string[] => [...request(tail).headers.keys()].sort()
    expect(names("/admin/v1/schedules/poll/run")).toEqual(["apikey", "authorization", "content-type"])
    expect(names("/functions/v1/hello")).toEqual(["authorization", "content-type", "x-supatype-acting-mode"])
    expect(sent.filter((r) => r.headers.has(HEADER))).toEqual([])
  })
})
