// Probe (d): what crosses the isolate boundary on the pinned Deno. Request, Response, Headers,
// ReadableStream (transferred), MessagePort, plus what a node:worker_threads Worker sees of env,
// permissions, Deno.serve and the importing of a relative module.
import { MessageChannel, Worker } from "node:worker_threads"

function tryPost(label: string, value: unknown, transfer: Transferable[] = []): void {
  const { port1, port2 } = new MessageChannel()
  try {
    // deno-lint-ignore no-explicit-any
    port1.postMessage(value, transfer as any)
    console.log(`${label}: postMessage ok`)
  } catch (e) {
    console.log(`${label}: ${(e as Error).name}: ${(e as Error).message}`)
  }
  port1.close()
  port2.close()
}
tryPost("Request", new Request("http://x/"))
tryPost("Response", new Response("x"))
tryPost("Headers", new Headers({ a: "b" }))
const rs = new ReadableStream()
tryPost("ReadableStream transferred", rs, [rs as unknown as Transferable])
const web = new globalThis.MessageChannel()
try {
  const rs2 = new ReadableStream()
  web.port1.postMessage(rs2, [rs2 as unknown as Transferable])
  console.log("ReadableStream over a web MessageChannel: ok")
} catch (e) {
  console.log(`ReadableStream over a web MessageChannel: ${(e as Error).name}: ${(e as Error).message}`)
}
web.port1.close()
const ab = new Uint8Array(8).buffer
tryPost("ArrayBuffer transferred", ab, [ab])

const src = `
const { parentPort } = require("node:worker_threads")
const out = {}
out.denoNamespace = typeof Deno
out.envSECRET = (() => { try { return Deno.env.get("SPIKE_SECRET") ?? null } catch (e) { return "throws " + e.message } })()
out.processEnvSECRET = process.env.SPIKE_SECRET ?? null
out.readEtc = (() => { try { Deno.readTextFileSync("/etc/hostname"); return "allowed" } catch (e) { return e.name } })()
out.permissionQueryRun = Deno.permissions.querySync({ name: "run" }).state
out.denoServe = typeof Deno.serve
out.serveBind = (() => { try { const s = Deno.serve({ port: 0, onListen() {} }, () => new Response("x")); s.shutdown(); return "binds a real port" } catch (e) { return e.name + ": " + e.message } })()
import(${JSON.stringify(new URL("./fns/hello.ts", import.meta.url).href)})
  .then((m) => { out.importTs = typeof m.default; parentPort.postMessage(out) })
  .catch((e) => { out.importTs = "fails " + e.message; parentPort.postMessage(out) })
`
Deno.env.set("SPIKE_SECRET", "main-only")
const w = new Worker(src, { eval: true, env: { SPIKE_SECRET: "worker-scoped" } })
const seen = await new Promise((r) => w.once("message", r))
console.log("inside a node:worker_threads Worker given env: { SPIKE_SECRET: 'worker-scoped' }:", JSON.stringify(seen, null, 1))
await w.terminate()
// A transferred stream and the Deno.serve call keep the loop alive; the probe is done.
Deno.exit(0)
