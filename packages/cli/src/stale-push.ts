/**
 * The guard against undoing a newer push from a branch that does not have it. The engine compares a
 * push with the database, so a branch cut before somebody tightened an access rule puts the old rule
 * back. Every push stores its schema files' hashes with its migration, and they are looked up in this
 * checkout's git history: content the branch has held is an older schema of its own, content it has
 * never held is a change the push would undo. Content rather than the commit pushed, because a squash
 * merge or a rebase drops that commit.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isShape, isString } from "@supatype/shared"
import type { SupatypeProjectConfig } from "./config.js"
import { errorMessage } from "./error-message.js"
import { readJsonFile } from "./json-file.js"
import { projectRootFromConfig, usesExternalDatabase } from "./project-config.js"
import { targetListMigrations, type DeployTarget, type MigrationListEntry, type PushExpectation } from "./resolve-target.js"
import { execFileClosingStdin, runCaptured } from "./run-captured.js"
import { cacheSchemaSourcesLocally, schemaSnapshotPath } from "./schema-sources.js"

/** What the check found: `stale` stops the push, `unchecked` lets it go on and is said. */
export type StalePush = { kind: "clear" } | { kind: "stale"; message: string } | { kind: "unchecked"; message: string }

const CLEAR: StalePush = { kind: "clear" }

interface DeployedFile {
  path: string
  sha256: string
}

const sha256 = (data: Buffer | string): string => createHash("sha256").update(data).digest("hex")

/** `git <args>` in `cwd`: its output, or undefined when it failed. */
async function git(cwd: string, args: readonly string[]): Promise<string | undefined> {
  const run = await runCaptured("git", args, { cwd })
  return run.status === 0 ? run.stdout : undefined
}

/**
 * Whether a push to `target` is held to the check: a linked environment or a database outside the
 * project's own stack. Not a preview, which several branches push to in turn.
 */
function isGuarded(target: DeployTarget, config: SupatypeProjectConfig, connection: string | undefined): boolean {
  if (target.environment === "preview" || target.environment.startsWith("branch:")) return false
  if (target.mode === "cloud" || target.mode === "self-host") return true
  return target.mode === "direct" && (connection !== undefined || usesExternalDatabase(config))
}

/** A target's migrations as they were before the push was planned, newest first, or why they could not be read. */
export type PushHistory = { migrations: MigrationListEntry[] } | { unread: string }

/**
 * The history a push to `target` is held to, or undefined for one that is not ({@link isGuarded}).
 * Read before the diff: a push that lands after this is then either in the diff or refused.
 */
export async function readPushHistory(config: SupatypeProjectConfig, target: DeployTarget, connection?: string): Promise<PushHistory | undefined> {
  if (!isGuarded(target, config, connection)) return undefined
  return targetListMigrations(target).then(
    (migrations) => ({ migrations }),
    (err: unknown) => ({ unread: errorMessage(err) }),
  )
}

/** Whether a migration is part of the schema in force: a failed, refused or rolled back one is not. */
const isInForce = (migration: MigrationListEntry): boolean => !migration.rolledBack && migration.status === "applied"

/** What a push planned on `history` tells the engine to expect once it holds its lock. */
export function expectationOf(history: PushHistory | undefined): PushExpectation | undefined {
  if (history === undefined || "unread" in history) return undefined
  const newest = history.migrations.find(isInForce)
  return newest === undefined ? { expect_no_migrations: true } : { expect_latest: newest.name }
}

/** The newest applied migration that stored its schema files, with them. One without any says nothing about what it changed. */
function newestWithFiles(migrations: readonly MigrationListEntry[]): { migration: MigrationListEntry; files: DeployedFile[] } | undefined {
  for (const migration of migrations) {
    if (!isInForce(migration)) continue
    const files = (migration.schemaSourcesManifest?.files ?? []).flatMap(({ path, sha256 }) => (sha256 === undefined ? [] : [{ path, sha256 }]))
    if (files.length > 0) return { migration, files }
  }
  return undefined
}

/** Whether this project's file at `file.path` is the deployed one. */
function isSameHere(root: string, file: DeployedFile): boolean {
  const path = join(root, file.path)
  return existsSync(path) && sha256(readFileSync(path)) === file.sha256
}

/** The sizes and contents `git cat-file --batch` printed for `ids`, by id. */
function parseBlobs(output: Buffer): Map<string, Buffer> {
  const blobs = new Map<string, Buffer>()
  let at = 0
  while (at < output.length) {
    const end = output.indexOf("\n", at)
    if (end === -1) break
    const [id, kind, size] = output.toString("utf8", at, end).split(" ")
    at = end + 1
    if (id === undefined || kind !== "blob") continue
    blobs.set(id, output.subarray(at, at + Number(size)))
    at += Number(size) + 1
  }
  return blobs
}

/** The contents of git blobs, by id. */
async function readBlobs(cwd: string, ids: readonly string[]): Promise<Map<string, Buffer>> {
  const options = { cwd, encoding: "utf8" as const, windowsHide: true, maxBuffer: 256 * 1024 * 1024 }
  const output = await new Promise<string>((resolve, reject) => {
    execFileClosingStdin("git", ["cat-file", "--batch"], options, `${ids.join("\n")}\n`, (err, stdout) => (err === null ? resolve(stdout) : reject(err)))
  })
  return parseBlobs(Buffer.from(output, "utf8"))
}

/** A file's hash as git stores it and with either line ending: a push hashes the working copy, which git may have converted. */
function hashesOf(blob: Buffer): string[] {
  const unix = blob.toString("utf8").replaceAll("\r\n", "\n")
  return [sha256(blob), sha256(unix), sha256(unix.replaceAll("\n", "\r\n"))]
}

/** Those of `files` whose content no commit reachable from HEAD has held at that path. `root` is the project's directory. */
async function neverHeld(root: string, files: readonly DeployedFile[]): Promise<DeployedFile[]> {
  const log = ["-c", "log.showRoot=true", "log", "--format=", "--raw", "--no-abbrev", "--no-renames", "--full-history", "-m", "-z", "--relative", "HEAD", "--"]
  const history = await git(root, [...log, ...files.map((file) => file.path)])
  if (history === undefined) throw new Error("git could not list the schema's history")
  const idsByPath = new Map<string, Set<string>>()
  for (const [, before = "", after = "", path = ""] of history.matchAll(/:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*\0([^\0]+)\0/g)) {
    const ids = idsByPath.get(path) ?? new Set<string>()
    for (const id of [before, after]) if (!/^0+$/.test(id)) ids.add(id)
    idsByPath.set(path, ids)
  }
  const all = [...new Set([...idsByPath.values()].flatMap((ids) => [...ids]))]
  const blobs = all.length === 0 ? new Map<string, Buffer>() : await readBlobs(root, all)
  return files.filter((file) => {
    const ids = [...(idsByPath.get(file.path) ?? [])]
    return !ids.some((id) => hashesOf(blobs.get(id) ?? Buffer.alloc(0)).includes(file.sha256))
  })
}

const isPushOrigin = isShape({ branch: isString, commit: isString })

const originPath = (cwd: string, migration: string): string => schemaSnapshotPath(cwd, migration).replace(/\.tar\.gz$/, ".json")

/**
 * Keeps an applied push's snapshot here, with the branch and commit it was made from: the next push
 * from that branch knows it as its own even when its files were never committed.
 */
export async function rememberPush(cwd: string, migration: string, snapshot: Buffer): Promise<void> {
  cacheSchemaSourcesLocally(cwd, migration, snapshot)
  const branch = (await git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]))?.trim()
  const commit = (await git(cwd, ["rev-parse", "HEAD"]))?.trim()
  if (branch === undefined || commit === undefined) return
  writeFileSync(originPath(cwd, migration), `${JSON.stringify({ branch, commit })}\n`)
}

/** Whether this checkout made the push named `migration` from the branch it is on, at a commit it still has. */
async function isOwnPush(cwd: string, migration: string): Promise<boolean> {
  if (!existsSync(schemaSnapshotPath(cwd, migration))) return false
  // Pushed from here by a CLI that did not record the branch: taken as this one's.
  if (!existsSync(originPath(cwd, migration))) return true
  const origin = readJsonFile(originPath(cwd, migration), isPushOrigin)
  if (origin === undefined) return false
  const branch = (await git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]))?.trim()
  return branch === origin.branch && (await git(cwd, ["merge-base", "--is-ancestor", origin.commit, "HEAD"])) !== undefined
}

function staleMessage(target: DeployTarget, migration: MigrationListEntry, files: readonly DeployedFile[]): string {
  // A database named by its address has no environment name of its own.
  const where = target.mode === "direct" ? "this database" : target.environment
  const by = migration.pushedBy ? ` by ${migration.pushedBy}` : ""
  return (
    `The newest schema push to ${where} (${migration.name}${by}, ${migration.appliedAt}) has changes this branch does not: ` +
    `${files.map((file) => file.path).join(", ")}. Pushing now would undo them. ` +
    "Merge the branch they came from into this one and push again, or push anyway with --force-over-newer. Nothing was changed."
  )
}

async function check(cwd: string, root: string, target: DeployTarget, migrations: readonly MigrationListEntry[]): Promise<StalePush> {
  const newest = newestWithFiles(migrations)
  // The hosted MCP's pushes are never in git, and have a guard of their own (mcp-last-push.ts).
  if (newest === undefined || newest.migration.pushedVia === "mcp") return CLEAR
  const differing = newest.files.filter((file) => !isSameHere(root, file))
  if (differing.length === 0 || (await isOwnPush(cwd, newest.migration.name))) return CLEAR
  const missing = await neverHeld(root, differing)
  if (missing.length === 0) return CLEAR
  if ((await git(root, ["rev-parse", "--is-shallow-repository"]))?.trim() === "true") {
    return {
      kind: "unchecked",
      message:
        `Not checked: whether this push undoes a newer one (${newest.migration.name}). This clone does not have the branch's full history. ` +
        "In GitHub Actions, give actions/checkout `fetch-depth: 0`.",
    }
  }
  return { kind: "stale", message: staleMessage(target, newest.migration, missing) }
}

/**
 * Whether a push from `cwd` to `target` would undo a newer push this branch does not have. Clear for
 * the local stack, a preview, and a project outside git, which has no history to look in.
 */
export async function checkStalePush(cwd: string, config: SupatypeProjectConfig, target: DeployTarget, history: PushHistory | undefined): Promise<StalePush> {
  if (history === undefined) return CLEAR
  const root = projectRootFromConfig(config, cwd)
  if ((await git(root, ["rev-parse", "--verify", "-q", "HEAD"])) === undefined) return CLEAR
  const unchecked = (why: string): StalePush => ({ kind: "unchecked", message: `Not checked: whether this push undoes a newer one (${why}).` })
  if ("unread" in history) return unchecked(history.unread)
  try {
    return await check(cwd, root, target, history.migrations)
  } catch (err) {
    return unchecked(errorMessage(err))
  }
}
