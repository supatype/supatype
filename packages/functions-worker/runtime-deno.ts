/**
 * Deno implementation of the worker's host contract ({@link WorkerRuntime}).
 *
 * This is the only shared worker module allowed to name the `Deno` global. Every host operation
 * is bound when this module is evaluated, before any function code can run, and exposed on a
 * frozen object, so function code sharing the process cannot redirect the worker's own calls.
 */

import type {
  RuntimeDirEntry,
  RuntimeEnv,
  RuntimeFileInfo,
  RuntimeFs,
  RuntimePermissionState,
  RuntimePermissions,
  RuntimeServer,
  RuntimeServeOptions,
  RuntimeSignals,
  WorkerRuntime,
} from "./runtime.ts"

const hostEnv = Deno.env
const envGet = hostEnv.get.bind(hostEnv)
const envSet = hostEnv.set.bind(hostEnv)
const envDelete = hostEnv.delete.bind(hostEnv)
const envToObject = hostEnv.toObject.bind(hostEnv)

const readTextFile = Deno.readTextFile.bind(Deno)
const stat = Deno.stat.bind(Deno)
const realPath = Deno.realPath.bind(Deno)
const readDir = Deno.readDir.bind(Deno)
const NotFound = Deno.errors.NotFound
const NotADirectory = Deno.errors.NotADirectory

const permissions = Deno.permissions
const queryPermission = permissions.query.bind(permissions)
const revokePermission = permissions.revoke.bind(permissions)

const denoServe = Deno.serve.bind(Deno)
const addSignalListener = Deno.addSignalListener.bind(Deno)
const denoExit = Deno.exit.bind(Deno)
const stdoutWriteSync = Deno.stdout.writeSync.bind(Deno.stdout)

const os = Deno.build.os
const pid = Deno.pid
const args = Object.freeze([...Deno.args])
const mainModule = Deno.mainModule

function readState(path: string): Promise<RuntimePermissionState> {
  return queryPermission({ name: "read", path }).then((status) => status.state)
}

function denoEnv(): RuntimeEnv {
  return Object.freeze({
    get: (name: string) => envGet(name),
    set: (name: string, value: string) => envSet(name, value),
    delete: (name: string) => envDelete(name),
    toObject: () => envToObject(),
  })
}

function denoFs(): RuntimeFs {
  return Object.freeze({
    readTextFile: (path: string) => readTextFile(path),
    stat: (path: string) => stat(path).then((info): RuntimeFileInfo => ({
      isFile: info.isFile,
      isDirectory: info.isDirectory,
      size: info.size,
      mtime: info.mtime ?? null,
    })),
    realPath: (path: string) => realPath(path),
    readDir: (path: string): AsyncIterable<RuntimeDirEntry> => readDir(path),
    isNotFound: (error: unknown) => error instanceof NotFound,
    isNotADirectory: (error: unknown) => error instanceof NotADirectory,
  })
}

function denoPermissions(): RuntimePermissions {
  return Object.freeze({
    readState,
    revokeRead: async (path: string): Promise<void> => {
      await revokePermission({ name: "read", path })
    },
  })
}

function denoSignals(): RuntimeSignals {
  return Object.freeze({
    addSignalListener: (signal: "SIGTERM" | "SIGINT", handler: () => void) => addSignalListener(signal, handler),
  })
}

export function createDenoRuntime(): WorkerRuntime {
  return Object.freeze({
    name: "deno",
    os,
    pid,
    args,
    env: denoEnv(),
    fs: denoFs(),
    permissions: denoPermissions(),
    signals: denoSignals(),
    serve: (options: RuntimeServeOptions, handler: (req: Request) => Response | Promise<Response>): RuntimeServer =>
      denoServe(options, handler),
    exit: (code: number): never => denoExit(code),
    writeStdout: (data: Uint8Array) => stdoutWriteSync(data),
    isMainModule: (moduleUrl: string) => moduleUrl === mainModule,
    importModule: async (specifier: string): Promise<unknown> => await import(specifier),
  })
}
