// Messages between the main thread and a function's isolate. A Request or Response cannot be
// structured-cloned (DataCloneError on Deno 2.9.8), so each crosses as its parts, with the body as a
// transferred ReadableStream.
//
// Two channels, because on Deno 2.9.8 a heap-limit hit inside a message handler (or any microtask
// after an await) is swallowed: the isolate lives on, its timers still fire, but its message ports
// never deliver again (mem-callback-probe.ts, mem-swallow-probe.ts). So:
//   private port: requests, responses, and ping -> usage (CPU from process.threadCpuUsage, heap,
//                 external). Silence here means the isolate is busy (counted as CPU) or deaf.
//   parentPort:   a bare "alive" beat from a timer. Beats arriving while pings go unanswered is the
//                 swallowed out-of-memory signature, and the isolate is killed as over its memory.

export interface FunctionContextLite {
  executionId: string
  functionName: string
  env: Record<string, string>
}

export type MainMessage =
  | { type: "ping" }
  | {
    type: "req"
    id: number
    method: string
    url: string
    headers: [string, string][]
    body: ReadableStream<Uint8Array> | null
    ctx: FunctionContextLite
  }

export type RequestMessage = Extract<MainMessage, { type: "req" }>

export interface Usage {
  cpuMs: number
  heapUsed: number
  external: number
}

export type HostMessage =
  | ({ type: "usage" } & Usage)
  | { type: "res"; id: number; status: number; statusText: string; headers: [string, string][]; body: ReadableStream<Uint8Array> | null }
  | { type: "err"; id: number; message: string }

export const ALIVE_BEAT = "alive"
