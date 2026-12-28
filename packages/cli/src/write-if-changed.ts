import { chmodSync, chownSync, existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, type Stats } from "node:fs"
import { errorCode } from "./error-message.js"
import { uniqueFileToken } from "./unique-file-token.js"

/** Rename errors Windows gives while another process holds the target open without delete sharing. */
const HELD_OPEN = new Set(["EPERM", "EACCES", "EBUSY"])

/** A reader holds a file for moments, so a few short waits usually outlast it. */
const ATTEMPTS = 4
const PAUSE_MS = 25

/**
 * Writes `text` to `path` unless it already holds it. Through a temporary file and a rename, so
 * whatever reads it meanwhile (a Deno another serve has running, a script reading `.env`) never
 * gets half of it. Left alone, a file keeps its mtime, which a running dev's watcher reads as
 * changed source: rewriting the same bytes restarted its functions worker on every push (0.9.2
 * round 4, S-3). The file keeps its mode, and a symlink stays a link to the file written. Whether
 * it wrote.
 *
 * On Windows a rename onto a file another process holds open fails with EPERM, where writing it in
 * place succeeds: push failed with a raw `EPERM: operation not permitted, rename` and left its
 * temporary files behind (0.9.2 round 5, S-6). The rename is tried again, and then the file is
 * written in place instead.
 */
export function writeIfChanged(path: string, text: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return false
  const target = existsSync(path) ? realpathSync(path) : path
  if (!replaceByRename(target, text)) writeFileSync(target, text, "utf8")
  return true
}

/** Puts `text` at `target` by renaming a temporary file over it; false when the file is held. */
function replaceByRename(target: string, text: string): boolean {
  // `.tmp.local`, so the one beside `.env`, which holds its secrets, is under `.env.*.local`.
  const temporary = `${target}.${uniqueFileToken()}.tmp.local`
  try {
    writeLike(temporary, text, existsSync(target) ? statSync(target) : undefined)
    renameWithRetry(temporary, target)
    return true
  } catch (err) {
    rmSync(temporary, { force: true })
    if (!HELD_OPEN.has(errorCode(err) ?? "")) throw err
    return false
  }
}

/** Writes a new file with the mode of the one it will replace, and its owner when run as root. */
function writeLike(path: string, text: string, replaced: Stats | undefined): void {
  if (replaced === undefined) return writeFileSync(path, text, "utf8")
  const mode = replaced.mode & 0o777
  writeFileSync(path, text, { encoding: "utf8", mode })
  // The umask narrows the mode a file is created with.
  chmodSync(path, mode)
  if (process.getuid?.() === 0) chownSync(path, replaced.uid, replaced.gid)
}

function renameWithRetry(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      return renameSync(from, to)
    } catch (err) {
      if (attempt === ATTEMPTS || !HELD_OPEN.has(errorCode(err) ?? "")) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS)
    }
  }
}
