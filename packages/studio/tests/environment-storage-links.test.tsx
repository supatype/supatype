// @vitest-environment jsdom
import React from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { BridgeMessage } from "@supatype/client/bindings"
import type { SupatypeClient } from "@supatype/client"
import { AdminClientContext } from "../src/hooks/useAdminClient.js"
import { AdminConfigContext } from "../src/hooks/useAdminConfig.js"
import { useAssetUrls } from "../src/hooks/useAssetUrls.js"
import { ConnectionCtx, type ProjectConnection } from "../src/hooks/useConnection.js"
import { PlatformCtx, type PlatformContext } from "../src/hooks/usePlatform.js"
import { bindPublicApi } from "../src/lib/studio-environment.js"
import { browserSignedUrl, savedStorageUrl, storagePublicUrl } from "../src/lib/storage-ref.js"
import { StorageBrowser } from "../src/views/StorageBrowser.js"
import { isolateEachTest, mount, settle, testClient, testConfig } from "./support.js"

// An <img>, a new tab and a previewed page send no X-Supatype-Environment, and Cloud's proxy answers
// a request without it from production. On Cloud a storage link is therefore the open environment's
// own public API, where a signed read also needs the public anon key.

const PROXY = "http://localhost/api/control-plane/projects/acme/proxy"
const STAGING = "https://acme-staging.supatype.io"
const CONNECTION: ProjectConnection = { apiUrl: STAGING, anonKey: "anon-staging" }
const SIGNED = `${STAGING}/storage/v1/object/sign/secret/photo.png?token=t0k&apikey=anon-staging`

interface Host { platform: PlatformContext; connection: ProjectConnection | undefined; url: string }

const CLOUD: Host = {
  platform: { platformUrl: "/api/control-plane", projectRef: "acme", environment: "staging" },
  connection: CONNECTION,
  url: PROXY,
}

const SELF_HOST: Host = {
  platform: { platformUrl: undefined, projectRef: undefined },
  connection: { apiUrl: "https://public.example.com", anonKey: "anon-self" },
  url: "http://localhost:8000/studio/proxy",
}

const PHOTO = {
  id: "o1", bucket_id: "", name: "photo.png", owner: null,
  metadata: { size: 10, mimetype: "image/png" },
  created_at: "2026-10-19T10:00:00Z", updated_at: "2026-10-19T10:00:00Z", last_accessed_at: "2026-10-19T10:00:00Z",
  size: 10, mimetype: "image/png",
}

function bucket(name: string, isPublic: boolean): Record<string, unknown> {
  return { id: name, name, public: isPublic, file_size_limit: null, allowed_mime_types: null, created_at: "2026-10-19T10:00:00Z", updated_at: "2026-10-19T10:00:00Z" }
}

async function answer(url: string): Promise<Response> {
  if (url.endsWith("/storage/v1/bucket")) return Response.json([bucket("pics", true), bucket("secret", false)])
  if (url.includes("/storage/v1/object/list/")) return Response.json([PHOTO], { headers: { "X-Total-Count": "1" } })
  if (url.includes("/storage/v1/object/sign/secret/photo.png")) return Response.json({ signedURL: "/object/sign/secret/photo.png?token=t0k" })
  return Response.json([])
}

isolateEachTest()

beforeEach(() => {
  vi.stubGlobal("fetch", (url: string) => answer(url))
})

async function show(host: Host, child: React.ReactElement, at = "/"): Promise<HTMLElement> {
  const view = await mount(
    <MemoryRouter initialEntries={[at]}>
      <PlatformCtx.Provider value={host.platform}>
        <ConnectionCtx.Provider value={host.connection}>
          <AdminConfigContext.Provider value={testConfig()}>
            <AdminClientContext.Provider value={testClient({ url: host.url })}>{child}</AdminClientContext.Provider>
          </AdminConfigContext.Provider>
        </ConnectionCtx.Provider>
      </PlatformCtx.Provider>
    </MemoryRouter>,
  )
  for (let i = 0; i < 5; i++) await settle()
  return view.container
}

async function thumbnails(host: Host, name: string): Promise<string[]> {
  const routes = (
    <Routes>
      <Route path="/media-storage/:bucket/files" element={<StorageBrowser />} />
    </Routes>
  )
  const container = await show(host, routes, `/media-storage/${name}/files`)
  return Array.from(container.querySelectorAll("img")).map((img) => img.getAttribute("src") ?? "")
}

describe("storage links on a Cloud environment", () => {
  it("loads a public object from that environment's API", async () => {
    expect(await thumbnails(CLOUD, "pics")).toEqual([`${STAGING}/storage/v1/object/public/pics/photo.png`])
  })

  it("loads a private object from that environment's API, with the anon key it asks for", async () => {
    expect(await thumbnails(CLOUD, "secret")).toEqual([SIGNED])
  })

  it("leaves a self-host Studio's links as they were, whatever connection it has", async () => {
    expect(await thumbnails(SELF_HOST, "pics")).toEqual(["http://localhost:8000/storage/v1/object/public/pics/photo.png"])
  })

  it("sends a previewed page links to that environment, keyed by the address the page knows", async () => {
    const posted: BridgeMessage[] = []
    const post = (message: BridgeMessage): void => { posted.push(message) }
    const values = { cover: { bucket: "secret", path: "photo.png" } }
    function Frame(): null {
      useAssetUrls(post, values)
      return null
    }
    await show(CLOUD, <Frame />)
    expect(posted.at(-1)).toMatchObject({ urls: { [`${STAGING}/storage/v1/object/public/secret/photo.png`]: SIGNED } })
  })
})

describe("environment storage URLs", () => {
  function bound(url: string, connection: ProjectConnection): SupatypeClient {
    const client = testClient({ url })
    bindPublicApi(client, connection)
    return client
  }
  const REF = { bucket: "pics", path: "a.png" }

  it("moves a relative proxy URL, which is what Cloud's Studio builds", () => {
    const client = bound("/api/control-plane/projects/acme/proxy", CONNECTION)
    expect(storagePublicUrl(client, REF)).toBe(`${STAGING}/storage/v1/object/public/pics/a.png`)
  })

  it("leaves a signed link on the proxy when there is no anon key to open it with", async () => {
    const client = bound(PROXY, { apiUrl: STAGING })
    const { url } = await browserSignedUrl(client, { bucket: "secret", path: "photo.png" }, 60)
    expect(url).toBe(`${PROXY}/storage/v1/object/sign/secret/photo.png?token=t0k`)
  })

  it("saves the address content has always held, so no environment's host goes into a record", () => {
    const client = bound("/api/control-plane/projects/acme/proxy", CONNECTION)
    expect(savedStorageUrl(client, REF)).toBe("/api/control-plane/projects/acme/proxy/storage/v1/object/public/pics/a.png")
  })
})
