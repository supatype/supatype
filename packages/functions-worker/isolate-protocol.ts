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
 *   parentPort:   a beat from a timer, with when it was made and how many messages the private port has
 *                 delivered. Beats made while a ping waits, with that number standing still, are the
 *                 swallowed-stop signature, and the isolate is stopped as over its memory. When they
 *                 were made and not when they arrive: a busy machine can hold up the main thread, and
 *                 the beats that queued meanwhile say nothing about a ping it had not sent.
 */

/** A beat: `at` is when it was made (sharedNow), and `delivered` counts the private port's messages the isolate has been given. */
export interface Beat {
  type: "alive"
  at: number
  delivered: number
}

/** Milliseconds on a clock that never goes back and that the main thread and every isolate read alike. */
export const sharedNow: () => number = ((origin, now) => () => origin + now())(performance.timeOrigin, performance.now.bind(performance))

/** The beat in a message on parentPort, which function code can post to as well; undefined for anything else. */
export function beatOf(m: unknown): Beat | undefined {
  if (typeof m !== "object" || m === null || !("type" in m) || m.type !== "alive") return undefined
  if (!("delivered" in m) || typeof m.delivered !== "number" || !("at" in m) || typeof m.at !== "number") return undefined
  return { type: "alive", at: m.at, delivered: m.delivered }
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
  /** The heap V8 holds for it, garbage included. */
  heapTotal: number
  /** Memory outside the V8 heap (ArrayBuffers). */
  external: number
  /** When the isolate answered (sharedNow), which is not when the answer is read. */
  at: number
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
