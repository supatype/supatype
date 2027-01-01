/**
 * The host contract the functions worker runs on.
 *
 * Every host operation the worker needs lives behind {@link WorkerRuntime}: process environment,
 * the filesystem, read permissions, the HTTP listener, signals and exit, the worker's own stdout,
 * which module is the main script, and loading a handler module. The rest of the worker imports
 * this module and never names a runtime-specific global such as `Deno`, so a new host (Node, Bun)
 * is one adapter module and a choice in this file, and the shared modules stay unchanged.
 *
 * Web APIs (Request, Response, Headers, fetch, streams, timers) and the Node compatibility APIs
 * the worker already uses (node:async_hooks, node:worker_threads, node:process, node:fs,
 * node:module) are available in every supported host, so they are shared directly. Request
 * handling, logging, error answers, usage metrics and handler loading are shared modules built on
 * them and on this contract.
 *
 * The adapter is the trust boundary too: it binds what it uses when it is evaluated, before any
 * function code is imported, and the returned object is frozen, so function code sharing the
 * process cannot replace the worker's host operations by editing the object.
 */

import { createDenoRuntime } from "./runtime-deno.ts"

export type RuntimeName = "deno" | "node" | "bun"

export interface RuntimeEnv {
  get(name: string): string | undefined
  set(name: string, value: string): void
  delete(name: string): void
  toObject(): Record<string, string>
}

export interface RuntimeDirEntry {
  readonly name: string
  readonly isFile: boolean
  readonly isDirectory: boolean
  readonly isSymlink: boolean
}

export interface RuntimeFileInfo {
  readonly isFile: boolean
  readonly isDirectory: boolean
  readonly size: number
  readonly mtime: Date | null
}

export interface RuntimeFs {
  readTextFile(path: string): Promise<string>
  stat(path: string): Promise<RuntimeFileInfo>
  realPath(path: string): Promise<string>
  /** Lazy directory listing: a missing directory raises on the first step, as the worker expects. */
  readDir(path: string): AsyncIterable<RuntimeDirEntry>
  isNotFound(error: unknown): boolean
  isNotADirectory(error: unknown): boolean
}

export type RuntimePermissionState = "granted" | "denied" | "prompt"

export interface RuntimePermissions {
  readState(path: string): Promise<RuntimePermissionState>
  revokeRead(path: string): Promise<void>
}

export interface RuntimeServeOptions {
  port: number
  hostname?: string
  onListen?: (params: { hostname: string; port: number }) => void
}

export interface RuntimeServer {
  /** Stops taking connections and resolves once the requests in flight have finished. */
  shutdown(): Promise<void>
  /** Resolves when the server has closed. */
  readonly finished: Promise<void>
  /** Where it listens, which is how a test finds a port it asked for with 0. */
  readonly addr: { hostname: string; port: number }
}

export interface RuntimeSignals {
  addSignalListener(signal: "SIGTERM" | "SIGINT", handler: () => void): void
}

export interface WorkerRuntime {
  readonly name: RuntimeName
  readonly os: string
  readonly pid: number
  readonly args: readonly string[]
  readonly env: RuntimeEnv
  readonly fs: RuntimeFs
  readonly permissions: RuntimePermissions
  readonly signals: RuntimeSignals
  serve(options: RuntimeServeOptions, handler: (req: Request) => Response | Promise<Response>): RuntimeServer
  exit(code: number): never
  writeStdout(data: Uint8Array): number
  isMainModule(moduleUrl: string): boolean
  importModule(specifier: string): Promise<unknown>
}

/** The runtime this worker process is running on. */
export const runtime: WorkerRuntime = createDenoRuntime()
