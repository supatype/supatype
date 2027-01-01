/**
 * Ambient types for IDE / tsserver (runtime is Deno in Docker).
 * Kept in sync with `@supatype/cli` edge-function ambient (`packages/cli/deno.d.ts`).
 */

interface DenoEnv {
  get(key: string): string | undefined
  set(key: string, value: string): void
  delete(key: string): void
  has(key: string): boolean
  toObject(): { [key: string]: string }
}

declare namespace Deno {
  const env: DenoEnv
  const args: string[]
  /** The URL of the main module, which is how the runtime tells a run script from an import. */
  const mainModule: string

  type PermissionState = "granted" | "denied" | "prompt"

  namespace permissions {
    interface PermissionDescriptor {
      name: string
      path?: string
    }
    interface PermissionStatus {
      state: PermissionState
    }
    function query(descriptor: PermissionDescriptor): Promise<PermissionStatus>
    function revoke(descriptor: PermissionDescriptor): Promise<PermissionState>
  }

  namespace errors {
    class NotFound extends Error {}
    class NotADirectory extends Error {}
    class PermissionDenied extends Error {}
  }

  interface DirEntry {
    name: string
    isFile: boolean
    isDirectory: boolean
    isSymlink: boolean
  }

  interface FileInfo {
    isFile: boolean
    isDirectory: boolean
    isSymlink: boolean
    size: number
    mtime: Date | null
  }

  function readDir(path: string): AsyncIterable<DirEntry>
  function stat(path: string): Promise<FileInfo>
  function utime(path: string, atime: Date | number, mtime: Date | number): Promise<void>
  function realPath(path: string): Promise<string>
  function symlink(target: string, path: string, options?: { type?: "dir" | "file" }): Promise<void>
  function readTextFile(path: string | URL): Promise<string>

  /** What `serve` returns: stopping it (stop.ts) waits for the requests in flight. */
  interface HttpServer {
    /** Stops taking connections; resolves once the requests in flight have finished. */
    shutdown(): Promise<void>
    /** Resolves when the server has closed. */
    readonly finished: Promise<void>
    /** Where it listens, which is how a test finds a port it asked for with 0. */
    readonly addr: { hostname: string; port: number }
  }

  function serve(
    options: { port: number; hostname?: string; onListen?: (params: { hostname: string; port: number }) => void },
    handler: (req: Request) => Response | Promise<Response>,
  ): HttpServer

  // What stop.ts uses to exit on a stop signal.
  const build: { readonly os: "darwin" | "linux" | "android" | "windows" | "freebsd" | "netbsd" | "aix" | "solaris" | "illumos" }
  function addSignalListener(signal: "SIGTERM" | "SIGINT", handler: () => void): void
  function exit(code?: number): never
  const pid: number

  /** The worker's own stdout, written to as it is unloaded (restart-request.ts). */
  const stdout: { writeSync(data: Uint8Array): number }

  // What tests/ uses to start the worker as a child process and give it a functions directory.
  interface TestContext {
    step(name: string, fn: () => void | Promise<void>): Promise<boolean>
  }
  function test(name: string, fn: (t: TestContext) => void | Promise<void>): void
  function test(definition: { name: string; ignore?: boolean; fn: (t: TestContext) => void | Promise<void> }): void
  function rename(from: string, to: string): Promise<void>
  function execPath(): string
  function makeTempDir(options?: { prefix?: string }): Promise<string>
  function makeTempFile(options?: { prefix?: string; suffix?: string }): Promise<string>
  function mkdir(path: string, options?: { recursive?: boolean }): Promise<void>
  function writeTextFile(path: string, data: string): Promise<void>
  function remove(path: string, options?: { recursive?: boolean }): Promise<void>

  type Signal = "SIGTERM" | "SIGKILL"

  /** The worker's own stderr, which the test harness passes a child's on to. */
  const stderr: { write(data: Uint8Array): Promise<number> }

  interface CommandOptions {
    args?: string[]
    cwd?: string | URL
    env?: Record<string, string>
    clearEnv?: boolean
    stdout?: "piped" | "inherit" | "null"
    stderr?: "piped" | "inherit" | "null"
  }

  interface ChildProcess {
    readonly stdout: ReadableStream<Uint8Array>
    readonly stderr: ReadableStream<Uint8Array>
    readonly status: Promise<{ success: boolean; code: number }>
    readonly pid: number
    kill(signal?: Signal): void
  }

  class Command {
    constructor(command: string, options?: CommandOptions)
    spawn(): ChildProcess
  }
}

/** The slice of `@std/assert` the tests use; Deno resolves the specifier at runtime and tsc cannot. */
declare module "jsr:@std/assert@1" {
  export function assertEquals(actual: unknown, expected: unknown, msg?: string): void
}

/**
 * The slice of Node's `async_hooks` the worker uses. Deno provides the module at runtime; tsc has no
 * `@types/node` here, and without this the import resolved to nothing and `store` was untyped.
 */
declare module "node:async_hooks" {
  export class AsyncLocalStorage<T> {
    getStore(): T | undefined
    run<R>(store: T, callback: () => R): R
  }
}
