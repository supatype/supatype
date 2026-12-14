/**
 * A hook's directory as a server takes it, with the project code the hook imports from outside it.
 *
 * Projects share code between functions and hooks (`hooks/x/index.ts` importing
 * `../../functions/_shared/deps.ts`). A server writes a hook back as its one directory, so those files
 * are packed into the upload under {@link OUTSIDE_DIR}, by their path from the project root, and every
 * specifier that crosses the hook's boundary is rewritten to match. Nothing is copied on disk: the
 * project keeps one copy, and each push packs it afresh, so it cannot drift.
 *
 * `_outside` is a folder the worker loads (a `.` prefix would be skipped, see `workerLoadsFile`) and a
 * name a project has no reason to give a folder of its own hook; a hook that already has the path a
 * packed file would take is refused rather than overwritten.
 */
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, posix, relative, resolve } from "node:path"

import { ADAPTER_IMPORT, pathInside, toPosixPath, workerLoadsFile } from "@supatype/shared"
import { relativeSpecifiers, rewriteRelativeSpecifiers } from "./worker-module-files.js"

/** The folder inside a hook's upload that holds the project files it imports from outside its directory. */
export const OUTSIDE_DIR = "_outside"

/** The most outside files one hook may pull in, so a stray import of a project's root cannot upload a repository. */
export const MAX_OUTSIDE_FILES = 50

/** The hook being packed: its directory, how to name it in a message, and the project root. */
export interface HookPackInput {
  name: string
  dir: string
  /** `<hooks dir>/<name>`, relative to the project. */
  where: string
  /** The project root, which the pulled-in files must stay inside. */
  root: string
}

/** A file being uploaded: where it is on disk, where it goes in the upload, and what it says. */
interface PackedFile {
  abs: string
  /** The `/` path in the upload, relative to the hook's directory. */
  key: string
  source: string
  moved: boolean
}

/** The adapter's absolute path as `hooks/<name>/index.ts` imports it: sent with every deploy, never packed. */
function adapterPath(hook: HookPackInput): string {
  return resolve(hook.dir, ADAPTER_IMPORT)
}

function refusal(hook: HookPackInput, importer: PackedFile, specifier: string, why: string): Error {
  const from = importer.moved ? importer.key.slice(OUTSIDE_DIR.length + 1) : `${hook.where}/${importer.key}`
  return new Error(`Hook "${hook.name}": ${from} imports ${specifier}, ${why}.`)
}

/** Where `target` (a file an import resolved to) is in the upload, as a `/` path from the hook's directory. */
function uploadKey(hook: HookPackInput, target: string): string {
  if (target === adapterPath(hook)) return ADAPTER_IMPORT
  if (pathInside(hook.dir, target)) return toPosixPath(relative(hook.dir, target))
  return `${OUTSIDE_DIR}/${toPosixPath(relative(hook.root, target))}`
}

/** An outside file read from disk, or a refusal saying why it cannot be sent. */
function readOutside(hook: HookPackInput, importer: PackedFile, specifier: string, target: string): PackedFile {
  if (!pathInside(hook.root, target)) throw refusal(hook, importer, specifier, "which is outside the project")
  const rel = toPosixPath(relative(hook.root, target))
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw refusal(hook, importer, specifier, `but ${rel} does not exist`)
  }
  if (!workerLoadsFile(rel)) {
    throw refusal(hook, importer, specifier, `but the worker does not load ${rel} (dot folders and non-source files are skipped)`)
  }
  return { abs: target, key: uploadKey(hook, target), source: readFileSync(target, "utf8"), moved: true }
}

/** Every file the hook's own files import from outside its directory, transitively, each once. */
function collectOutside(hook: HookPackInput, own: PackedFile[]): PackedFile[] {
  const byAbs = new Map<string, PackedFile>(own.map((file) => [file.abs, file]))
  const pulled: PackedFile[] = []
  const queue = [...own]
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const specifier of relativeSpecifiers(next.source)) {
      const target = resolve(dirname(next.abs), specifier)
      if (target === adapterPath(hook) || byAbs.has(target)) continue
      if (pathInside(hook.dir, target)) throw refusal(hook, next, specifier, `but ${hook.where}/${uploadKey(hook, target)} does not exist`)
      const file = readOutside(hook, next, specifier, target)
      if (pulled.length === MAX_OUTSIDE_FILES) {
        throw refusal(hook, next, specifier, `which would make this hook pull in more than ${MAX_OUTSIDE_FILES} files from outside ${hook.where}/`)
      }
      byAbs.set(target, file)
      pulled.push(file)
      queue.push(file)
    }
  }
  return pulled
}

/** The specifier from the file at `from` to the one at `to`, both `/` paths in the upload, written as an import. */
function specifierBetween(from: string, to: string): string {
  // Anchored under a fake root so a `..` that leaves the hook's directory (the adapter) still resolves.
  const rel = posix.relative(posix.dirname(`/h/${from}`), `/h/${to}`)
  return rel.startsWith(".") ? rel : `./${rel}`
}

/** `file`'s source with every specifier that crosses the hook's boundary pointed at where its target now is. */
function rewritten(hook: HookPackInput, file: PackedFile, moved: ReadonlySet<string>): string {
  return rewriteRelativeSpecifiers(file.source, (specifier) => {
    const target = resolve(dirname(file.abs), specifier)
    if (file.moved === moved.has(target)) return specifier
    return specifierBetween(file.key, uploadKey(hook, target))
  })
}

/**
 * The files to upload for a hook: its own (`own`, by path under its directory) and every outside file
 * they import, with the specifiers between them rewritten. Files that cross no boundary are unchanged.
 */
export function packHookFiles(hook: HookPackInput, own: Readonly<Record<string, string>>): Record<string, string> {
  const ownFiles = Object.entries(own).map(([key, source]) => ({ abs: join(hook.dir, key), key, source, moved: false }))
  const pulled = collectOutside(hook, ownFiles)
  const clash = pulled.find((file) => own[file.key] !== undefined)
  if (clash !== undefined) {
    throw new Error(`Hook "${hook.name}" has a file at ${hook.where}/${clash.key}, the path its imports from outside the hook are packed into. Rename it.`)
  }
  const moved: ReadonlySet<string> = new Set(pulled.map((file) => file.abs))
  return Object.fromEntries([...ownFiles, ...pulled].map((file) => [file.key, rewritten(hook, file, moved)]))
}
