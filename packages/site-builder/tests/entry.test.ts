import { spawn, spawnSync } from "node:child_process"
import { createServer } from "node:http"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { afterEach, describe, expect, it } from "vitest"
import { tarGz } from "./support/tar.js"

const ENTRY = join(import.meta.dirname, "..", "dist", "main.js")
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "supatype-entry-"))
  roots.push(root)
  return root
}

describe.skipIf(!existsSync(ENTRY))("supatype-site-build entrypoint", () => {
  it("builds a static source snapshot into the mounted output directory", () => {
    const root = tempRoot()
    const request = join(root, "request")
    const secrets = join(root, "secrets")
    const output = join(root, "output")
    mkdirSync(request)
    mkdirSync(secrets)
    writeFileSync(join(secrets, "CMS_TOKEN"), "token-value")
    writeFileSync(join(request, "source.tar.gz"), tarGz([
      { path: "index.html", data: "<h1>hello</h1>" },
      { path: "assets/app.js", data: "console.log('hi')" },
    ]))
    writeFileSync(join(request, "manifest.json"), JSON.stringify({
      build: { framework: "static", packageManager: "npm", directory: ".", outputDirectory: ".", spa: true },
      apiUrl: "https://api.example.com",
      anonKey: "anon-key",
      publicEnv: { MAPS_KEY: "public" },
      secrets: ["CMS_TOKEN"],
    }))
    const result = spawnSync(process.execPath, [
      ENTRY, "--request-dir", request, "--secrets-dir", secrets, "--output-dir", output,
    ], { encoding: "utf8" })
    expect(result.status, result.stderr).toBe(0)
    expect(readFileSync(join(output, "index.html"), "utf8")).toBe("<h1>hello</h1>")
    expect(readFileSync(join(output, "assets/app.js"), "utf8")).toBe("console.log('hi')")
  })

  it("exits non-zero on a traversal entry without writing output", () => {
    const root = tempRoot()
    const request = join(root, "request")
    const output = join(root, "output")
    mkdirSync(request)
    writeFileSync(join(request, "source.tar.gz"), tarGz([{ path: "../escape", data: "x" }]))
    writeFileSync(join(request, "manifest.json"), JSON.stringify({ build: { framework: "static" } }))
    const result = spawnSync(process.execPath, [ENTRY, "--request-dir", request, "--output-dir", output], { encoding: "utf8" })
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain("dot segment")
    expect(existsSync(join(output, "index.html"))).toBe(false)
    expect(existsSync(join(root, "escape"))).toBe(false)
  })

  it("reads the Cloud layout: env manifest, source parts, /build secrets and token, and uploads /output tar.gz", async () => {
    const root = tempRoot()
    const source = join(root, "source")
    const secrets = join(root, "secrets")
    const output = join(root, "output")
    mkdirSync(source)
    mkdirSync(secrets)
    writeFileSync(join(secrets, "CMS_TOKEN"), "token-value")
    const archive = tarGz([{ path: "index.html", data: "<h1>cloud</h1>" }, { path: "assets/app.js", data: "js" }])
    const cut = Math.floor(archive.length / 2)
    writeFileSync(join(source, "part-000"), archive.subarray(0, cut))
    writeFileSync(join(source, "part-001"), archive.subarray(cut))
    const tokenFile = join(root, "token")
    writeFileSync(tokenFile, "upload-token-value\n")
    const received: Array<{ auth: string | undefined; type: string | undefined; body: Buffer }> = []
    const server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on("data", (chunk: Buffer) => chunks.push(chunk))
      req.on("end", () => {
        received.push({ auth: req.headers.authorization, type: req.headers["content-type"], body: Buffer.concat(chunks) })
        res.writeHead(200, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ data: { uploaded: true } }))
      })
    })
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    const address = server.address()
    const port = typeof address === "object" && address !== null ? address.port : 0
    const manifest = JSON.stringify({
      build: { framework: "static", packageManager: "npm", directory: ".", outputDirectory: ".", spa: true },
      apiUrl: "https://api.example.com",
      anonKey: "anon-key",
      publicEnv: { MAPS_KEY: "public" },
      secrets: ["CMS_TOKEN"],
      sourceParts: 2,
      uploadUrl: `http://127.0.0.1:${port}/projects/stqwerty12/site/builds/id/output`,
    })
    const result = await new Promise<{ status: number | null; stderr: string }>((resolve) => {
      const child = spawn(process.execPath, [ENTRY], {
        env: {
          ...process.env,
          SUPATYPE_BUILD_MANIFEST: manifest,
          SUPATYPE_BUILD_SOURCE_DIR: source,
          SUPATYPE_BUILD_SECRETS_DIR: secrets,
          SUPATYPE_BUILD_TOKEN_FILE: tokenFile,
          SUPATYPE_BUILD_OUTPUT_DIR: output,
        },
      })
      let stderr = ""
      child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString() })
      child.on("close", (status) => resolve({ status, stderr }))
    })
    server.close()
    expect(result.status, result.stderr).toBe(0)
    expect(received).toHaveLength(1)
    expect(received[0]?.auth).toBe("Bearer upload-token-value")
    expect(received[0]?.type).toBe("application/gzip")
    const raw = gunzipSync(received[0]!.body)
    expect(raw.includes(Buffer.from("<h1>cloud</h1>"))).toBe(true)
    expect(raw.includes(Buffer.from("assets/app.js"))).toBe(true)
  })
})
