import type { TransferListItem } from "node:worker_threads"
import type { FunctionContext } from "./invocation.ts"
import type { LogLine } from "./logging.ts"

/**
 * Messages between the main thread and one function's isolate (a `node:worker_threads` Worker).
 *
 * A Request or Response cannot be structured-cloned (DataCloneError on Deno 2.9.8), so each crosses
 * as its parts, the body as a transferred ReadableStream that still streams chunk by chunk.
 *
 * Two channels, because on Deno 2.9.8 a heap-limit stop inside a message handler (or any microtask
 * after an await) is swallowed: the isolate lives on, its timers still fire, but its message ports
 * never deliver again (tests/isolate-deno-oom.test.ts pins this).
 *   private port: calls, answers, log lines, and ping to usage. Silence here means the isolate is
 *                 busy (counted as CPU) or deaf.
 *   parentPort:   a beat from a timer, with how many messages the private port has delivered. Beats
 *                 that go on while a ping waits and that number stands still is the swallowed-stop
 *                 signature, and the isolate is stopped as over its memory.
 */

/** A beat: `delivered` counts the private port's messages the isolate has been given. */
export interface Beat {
  type: "alive"
  delivered: number
}

/** The beat in a message on parentPort, which function code can post to as well; undefined for anything else. */
export function beatOf(m: unknown): Beat | undefined {
  if (typeof m !== "object" || m === null || !("type" in m) || m.type !== "alive") return undefined
  return "delivered" in m && typeof m.delivered === "number" ? { type: "alive", delivered: m.delivered } : undefined
}
/** How often the isolate beats and the supervisor pings, in milliseconds. */
export const POLL_MS = 50

export interface CallMessage {
  type: "call"
  id: number
  method: string
  url: string
  headers: [string, string][]
  body: ReadableStream<Uint8Array> | null
  ctx: FunctionContext
}

export type MainMessage = { type: "ping" } | { type: "abort"; id: number } | CallMessage

export interface Usage {
  /** CPU of the isolate's own thread, in milliseconds. */
  cpuMs: number
  heapUsed: number
  /** Memory outside the V8 heap (ArrayBuffers). */
  external: number
}

export interface AnswerMessage {
  type: "answer"
  id: number
  status: number
  statusText: string
  headers: [string, string][]
  body: ReadableStream<Uint8Array> | null
}

export type HostMessage =
  | ({ type: "usage" } & Usage)
  | AnswerMessage
  | { type: "failed"; id: number; message: string }
  | { type: "load-failed"; message: string }
  | { type: "log"; line: LogLine }

/** The header pairs of `headers`, which a Headers cannot post as itself. */
export function headerPairs(headers: Headers): [string, string][] {
  const pairs: [string, string][] = []
  headers.forEach((value, name) => pairs.push([name, value]))
  return pairs
}

/** Node's types do not list web streams as transferable, though the runtime transfers them. */
function isTransferable(value: unknown): value is TransferListItem {
  return value instanceof ReadableStream
}

/** Web streams as a transfer list (see tests/isolate-stream.test.ts, which sends one both ways). */
export function streamTransfer(streams: ReadableStream<Uint8Array>[]): TransferListItem[] {
  return streams.flatMap((stream) => (isTransferable(stream) ? [stream] : []))
}
