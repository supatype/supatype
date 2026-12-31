// node scripts/check-builder-dev-hosts.mjs <web-app|brochure> [installed copy of the template]
//
// An app builder template's dev server must refuse a host name it was not given (a page on another
// site could otherwise read it by DNS rebinding), and take the one a preview host sets in
// __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS. Starts the real server and asks it.
import { spawn } from "node:child_process"
import { request } from "node:http"
import { resolve } from "node:path"

const SERVERS = { "web-app": ["node_modules/vite/bin/vite.js"], brochure: ["node_modules/astro/astro.js", "dev"] }
const PORT = 47620
const PREVIEW = "preview.test"

const [template = "", folder = `templates/builder/${template}`] = process.argv.slice(2)
if (!(template in SERVERS)) throw new Error(`Name one of: ${Object.keys(SERVERS).join(", ")}`)

const pause = (ms) => new Promise((done) => setTimeout(done, ms))

/** The status the server answers a request that names `host`. */
function status(host) {
  return new Promise((done, fail) => {
    request({ host: "127.0.0.1", port: PORT, path: "/", headers: { host } }, (res) => {
      res.resume()
      done(res.statusCode)
    })
      .on("error", fail)
      .end()
  })
}

async function listening() {
  for (let tries = 0; tries < 120; tries += 1) {
    const answered = await status("localhost").catch(() => null)
    if (answered !== null) return
    await pause(500)
  }
  throw new Error("The dev server did not start")
}

/** What the server answers for each host, run with `allowed` as the preview host's variable. */
async function ask(allowed, hosts) {
  const env = { ...process.env, __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: allowed }
  const args = [...SERVERS[template], "--port", String(PORT), "--host", "127.0.0.1"]
  const server = spawn(process.execPath, args, { cwd: resolve(folder), env, stdio: "ignore" })
  try {
    await listening()
    return await Promise.all(hosts.map(status))
  } finally {
    const stopped = new Promise((done) => server.once("exit", done))
    if (server.kill()) await stopped
  }
}

const [unset] = await ask("", [PREVIEW])
const [given, other] = await ask(PREVIEW, [PREVIEW, "elsewhere.test"])
const results = [
  ["a host nobody set is refused", unset, 403],
  ["the preview host is accepted", given, 200],
  ["another host is still refused", other, 403],
]
for (const [what, got, wanted] of results) console.log(`${got === wanted ? "ok  " : "FAIL"} ${template}: ${what} (${got})`)
process.exit(results.every(([, got, wanted]) => got === wanted) ? 0 : 1)
