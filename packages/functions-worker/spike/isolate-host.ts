// Runs inside one function's isolate (a node:worker_threads Worker). Loads the function module, then
// turns each request message into a Request, calls the handler, and sends the Response back in parts.
//
// The private port arrives in workerData and is removed from it before the function is imported, and
// the usage readers are bound before the import too: function code shares this isolate, and with the
// port or a patched process.threadCpuUsage it could report made-up usage.
import { parentPort, workerData } from "node:worker_threads"
import type { MessagePort } from "node:worker_threads"
import process from "node:process"
import { ALIVE_BEAT } from "./protocol.ts"
import type { HostMessage, MainMessage, RequestMessage } from "./protocol.ts"

type Handler = (req: Request, ctx: RequestMessage["ctx"]) => Response | Promise<Response>

const port = workerData.port as MessagePort
const entrypoint = workerData.entrypoint as string
delete workerData.port
const threadCpu = process.threadCpuUsage.bind(process)
const memoryUsage = process.memoryUsage.bind(process)
const beat = parentPort!.postMessage.bind(parentPort!)

const send = (msg: HostMessage, transfer: Transferable[] = []): void =>
  // deno-lint-ignore no-explicit-any
  port.postMessage(msg, transfer as any)

function usage(): HostMessage {
  const cpu = threadCpu()
  const mem = memoryUsage()
  return { type: "usage", cpuMs: (cpu.user + cpu.system) / 1000, heapUsed: mem.heapUsed, external: mem.external }
}

async function handle(handler: Handler, msg: RequestMessage): Promise<void> {
  try {
    const req = new Request(msg.url, {
      method: msg.method,
      headers: msg.headers,
      ...(msg.body !== null && { body: msg.body, duplex: "half" }),
    })
    const res = await handler(req, msg.ctx)
    const body = res.body
    send(
      { type: "res", id: msg.id, status: res.status, statusText: res.statusText, headers: [...res.headers], body },
      body ? [body as unknown as Transferable] : [],
    )
  } catch (err) {
    send({ type: "err", id: msg.id, message: err instanceof Error ? err.message : String(err) })
  }
}

const mod = await import(entrypoint)
const handler: Handler = mod.default ?? mod.handler

port.on("message", (msg: MainMessage) => {
  if (msg.type === "ping") send(usage())
  else void handle(handler, msg)
})
setInterval(() => beat(ALIVE_BEAT), 50)
send(usage())
