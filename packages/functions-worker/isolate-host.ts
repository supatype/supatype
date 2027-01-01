/**
 * Runs inside one function's isolate (a `node:worker_threads` Worker). Installs what the main thread
 * installed for in-process functions, because every global is per isolate: the structured console
 * (its lines forwarded to the main thread, which writes and tails them), the stack `fetch` patch,
 * and the invocation store. Then loads the function and answers calls.
 *
 * The private port arrives in workerData and is removed from it before the function is imported,
 * and the usage readers are bound before the import too: function code shares this isolate, and with
 * the port or a patched process.threadCpuUsage it could report made-up usage.
 */
import { parentPort, workerData } from "node:worker_threads"
import { MessagePort } from "node:worker_threads"
import process from "node:process"
import { requireHandler } from "./handler-module.ts"
import type { Handler } from "./handler-module.ts"
import { runInvocation } from "./invocation.ts"
import { forwardLines, installStructuredLogging } from "./logging.ts"
import type { LogLine } from "./logging.ts"
import { headerPairs, POLL_MS, sharedNow, streamTransfer } from "./isolate-protocol.ts"
import type { Beat, CallMessage, HostMessage, MainMessage, Usage } from "./isolate-protocol.ts"
import { endUserAddress, HOOK_DEPTH_HEADER, installStackFetch } from "./stack-fetch.ts"
import { installSourceSnapshot } from "./source-snapshot.ts"
import { runtime } from "./runtime.ts"
import type { FunctionSourceSnapshot, SourceFormat } from "./source-snapshot.ts"

/** Removes `names` from the data the isolate started with, so function code cannot read them. */
function forget(data: unknown, names: string[]): void {
  if (typeof data === "object" && data !== null) for (const name of names) Reflect.deleteProperty(data, name)
}

function isStringRecord(value: unknown): value is Readonly<Record<string, string>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  return Object.keys(value).every((key) => typeof Reflect.get(value, key) === "string")
}

function isFormatRecord(value: unknown): value is Readonly<Record<string, SourceFormat>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  return Object.keys(value).every((key) => {
    const format: unknown = Reflect.get(value, key)
    return format === "module" || format === "commonjs" || format === "json"
  })
}

/** Whether `value` is a snapshot of source text by path. */
function isSourceSnapshot(value: unknown): value is FunctionSourceSnapshot {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const field = (name: string): unknown => Reflect.get(value, name)
  const roots = field("roots")
  if (!Array.isArray(roots) || !roots.every((root) => typeof root === "string")) return false
  const files = field("files")
  const bytes = field("bytes")
  const unavailable = field("unavailable")
  return isStringRecord(field("sources")) &&
    isFormatRecord(field("formats")) &&
    isStringRecord(field("verified")) &&
    isStringRecord(field("failures")) &&
    typeof files === "number" && Number.isFinite(files) &&
    typeof bytes === "number" && Number.isFinite(bytes) &&
    (unavailable === undefined || typeof unavailable === "string")
}

/** Whether `value` is what the main thread starts an isolate with; a boundary, so it is checked. */
function isHostInit(value: unknown): value is HostInit {
  return typeof value === "object" && value !== null &&
    "entrypoint" in value && typeof value.entrypoint === "string" &&
    "port" in value && value.port instanceof MessagePort &&
    "forwardingSecret" in value && typeof value.forwardingSecret === "string" &&
    "stackOrigin" in value && (value.stackOrigin === null || typeof value.stackOrigin === "string") &&
    "sources" in value && isSourceSnapshot(value.sources)
}

function hostInit(data: unknown): HostInit {
  if (!isHostInit(data)) throw new Error("isolate started without its entrypoint and port")
  const { entrypoint, port, forwardingSecret, stackOrigin, sources } = data
  return { entrypoint, port, forwardingSecret, stackOrigin, sources }
}

interface HostInit {
  entrypoint: string
  port: MessagePort
  forwardingSecret: string
  stackOrigin: string | null
  sources: FunctionSourceSnapshot
}

const init: HostInit = hostInit(workerData)
const { entrypoint, port, forwardingSecret, stackOrigin, sources } = init
forget(workerData, ["port", "forwardingSecret", "sources"])
const postBeat = parentPort!.postMessage.bind(parentPort!)
/** The private port's messages so far, for the beat. */
let delivered = 0
const threadCpu: (() => { user: number; system: number }) | undefined = process.threadCpuUsage?.bind(process)
const memoryUsage = process.memoryUsage.bind(process)

function send(msg: HostMessage, transfer: ReadableStream<Uint8Array>[] = []): void {
  port.postMessage(msg, streamTransfer(transfer))
}

/** The most lines forwarded between two beats, and how many there have been since the last. */
const MAX_LINES = 2000
let lines = 0

/**
 * Forwards a log line. A loop that logs and never yields would bury the main thread in lines, which
 * then never gets to stopping it, so past MAX_LINES the lines are dropped until the isolate beats
 * again, which such a loop never lets it do.
 */
function forwardLine(line: LogLine): void {
  lines++
  if (lines < MAX_LINES) send({ type: "log", line })
  else if (lines === MAX_LINES) send({ type: "log", line: { ...line, level: "warn", message: `more than ${MAX_LINES} log lines without a pause: the next ones are dropped` } })
}

function beat(): void {
  lines = 0
  postBeat({ type: "alive", at: sharedNow(), delivered } satisfies Beat)
}

function usage(): Usage {
  const cpu = threadCpu?.() ?? { user: 0, system: 0 }
  const mem = memoryUsage()
  return { cpuMs: (cpu.user + cpu.system) / 1000, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal, external: mem.external, at: sharedNow() }
}

/** The call as the main thread made it: a Request from its parts, aborted when the main thread says so. */
function requestOf(msg: CallMessage, signal: AbortSignal): Request {
  const init: RequestInit & { duplex?: "half" } = { method: msg.method, headers: msg.headers, signal }
  if (msg.body !== null) Object.assign(init, { body: msg.body, duplex: "half" })
  return new Request(msg.url, init)
}

async function answerCall(handler: Handler, msg: CallMessage, aborts: Map<number, AbortController>): Promise<void> {
  const controller = new AbortController()
  aborts.set(msg.id, controller)
  try {
    const req = requestOf(msg, controller.signal)
    const inbound = { hookDepth: req.headers.get(HOOK_DEPTH_HEADER), clientAddress: endUserAddress(req.headers) }
    const res = await runInvocation(msg.ctx, inbound, async () => handler(req, msg.ctx))
    const body = res.body
    send(
      { type: "answer", id: msg.id, status: res.status, statusText: res.statusText, headers: headerPairs(res.headers), body },
      body ? [body] : [],
    )
  } catch (err) {
    send({ type: "failed", id: msg.id, message: err instanceof Error ? err.message : String(err) })
  } finally {
    aborts.delete(msg.id)
  }
}

function listen(handler: Handler): void {
  const aborts = new Map<number, AbortController>()
  port.on("message", (msg: MainMessage) => {
    delivered++
    if (msg.type === "ping") send({ type: "usage", ...usage() })
    else if (msg.type === "abort") aborts.get(msg.id)?.abort(new Error("function_timeout"))
    else void answerCall(handler, msg, aborts)
  })
}

async function start(): Promise<void> {
  installStructuredLogging()
  forwardLines(forwardLine)
  installStackFetch({ origin: stackOrigin, forwardingSecret })
  installSourceSnapshot(sources)
  try {
    listen(requireHandler(await runtime.importModule(entrypoint)))
  } catch (err) {
    return send({ type: "load-failed", message: err instanceof Error ? err.message : String(err) })
  }
  setInterval(beat, POLL_MS)
  send({ type: "usage", ...usage() })
}

await start()
