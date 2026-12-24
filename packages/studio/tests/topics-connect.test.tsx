// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import React from "react"
import { MemoryRouter } from "react-router-dom"
import { StudioCore } from "../src/StudioCore.js"
import { getPageBreadcrumbs } from "../src/components/Sidebar.js"
import { isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"
import { TOPICS_PROXY, newBackend, stubTopicsBackend, type TopicsBackend } from "./topics-support.js"

/**
 * Topics > Connect: the Kafka address and login, as the server declares them on the database
 * connection route, or why there is no Kafka port.
 */

const CLIENT = testClient({ url: TOPICS_PROXY, token: "token" })
const KAFKA = {
  host: "localhost",
  port: 9092,
  securityProtocol: "SASL_SSL",
  saslMechanism: "PLAIN",
  user: "supatype_admin",
  caFile: "/home/dev/my app/.supatype/kafka/ca.crt",
}
const NO_ADDRESS = "This server does not report a Kafka address. Update Supatype to see it here."

isolateEachTest()

async function connectPage(over: Partial<TopicsBackend>): Promise<string> {
  stubTopicsBackend(newBackend(over))
  const { container } = await mount(
    <MemoryRouter initialEntries={["/topics/connect"]}>
      <StudioCore config={testConfig()} client={CLIENT} />
    </MemoryRouter>,
  )
  await settle(8)
  return container.querySelector("main")?.textContent ?? ""
}

function connection(extra: Record<string, unknown>): Record<string, unknown> {
  return { direct: null, pooler: null, ...extra }
}

describe("Topics > Connect", () => {
  it("shows the bootstrap address, the login and the CA file the server declared", async () => {
    const text = await connectPage({ connection: connection({ kafka: KAFKA }) })
    for (const value of ["localhost:9092", "SASL_SSL", "PLAIN", "supatype_admin", KAFKA.caFile]) {
      expect(text).toContain(value)
    }
    expect(text).toContain("database password")
  })

  it("names the project's Kafka topics and gives a kcat command for the first", async () => {
    const text = await connectPage({ connection: connection({ kafka: KAFKA }) })
    expect(text).toContain("topics.order_events_q")
    expect(text).toContain("topics.audit_log_q")
    expect(text).toContain(
      "kcat -b localhost:9092 -X security.protocol=SASL_SSL -X sasl.mechanisms=PLAIN" +
        " -X sasl.username=supatype_admin -X sasl.password=[YOUR-PASSWORD]" +
        " -X ssl.ca.location='/home/dev/my app/.supatype/kafka/ca.crt' -C -t topics.order_events_q",
    )
  })

  it("brackets an IPv6 host and leaves the CA out when there is none", async () => {
    const { caFile: _caFile, ...publicCert } = KAFKA
    const text = await connectPage({ connection: connection({ kafka: { ...publicCert, host: "::1" } }), noTopics: true })
    expect(text).toContain("[::1]:9092")
    expect(text).not.toContain("CA file")
    expect(text).not.toContain("ssl.ca.location")
    expect(text).toContain("-C -t topics.[YOUR-TOPIC]_q")
  })

  it("copies the bootstrap address", async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal("navigator", { clipboard: { writeText } })
    await connectPage({ connection: connection({ kafka: KAFKA }) })
    const copy = document.body.querySelector<HTMLButtonElement>('button[aria-label="Copy bootstrap servers"]')
    copy?.click()
    await settle()
    expect(writeText).toHaveBeenCalledWith("localhost:9092")
  })

  it("says why there is no Kafka port", async () => {
    const reason = "The schema declares no Topic, so no Kafka port is open."
    const text = await connectPage({ connection: connection({ kafka: null, kafkaUnavailable: reason }) })
    expect(text).toContain(reason)
    expect(text).not.toContain("kcat")
  })

  it("asks for an update when the server says nothing about Kafka", async () => {
    const text = await connectPage({ connection: connection({}) })
    expect(text).toContain(NO_ADDRESS)
    expect(text).not.toContain("kcat")
  })

  it("is breadcrumbed like its siblings", () => {
    expect(getPageBreadcrumbs("/topics/connect", testConfig())).toEqual(["Topics", "Connect"])
  })
})
