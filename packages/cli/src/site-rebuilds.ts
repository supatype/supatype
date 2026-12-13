/**
 * `supatype site rebuild | rebuilds`: asking the project's server to rebuild the static site, and
 * reading what it did. The routes are the same on Supatype Cloud and a self-hosted stack
 * (`/projects/:ref/site/rebuilds`), so one path shape serves both.
 */
import {
  isFinalSiteRebuild,
  isSiteRebuildListing,
  isSiteRebuildResumed,
  isSiteRebuildRow,
  isSiteRebuildTestResult,
  type Guard,
  type SiteRebuildListing,
  type SiteRebuildRow,
  type SiteRebuildTestResult,
} from "@supatype/shared"
import type { DeployTarget } from "./resolve-target.js"
import { targetFetch } from "./target-client.js"
import { targetRequest, type TargetCall } from "./target-request.js"

const BASE = "/site/rebuilds"

/** How often `--wait` asks, and the longest it waits: a build plus the 30 minutes a deploy is given to show up. */
export const WAIT_POLL_MS = 5_000
export const WAIT_LIMIT_MS = 45 * 60_000

/** One request to the rebuild routes, its answer checked by `guard`. */
function call<T>(target: DeployTarget, request: TargetCall, guard: Guard<T>): Promise<T> {
  return targetFetch(target.apiBaseUrl, target.apiPrefix, targetRequest(target, request), guard)
}

/** The newest rebuilds with the trigger's state. */
export function listRebuilds(target: DeployTarget, limit: number): Promise<SiteRebuildListing> {
  return call(target, { method: "GET", subpath: `${BASE}?limit=${limit}` }, isSiteRebuildListing)
}

/** One rebuild. */
export function getRebuild(target: DeployTarget, id: string): Promise<SiteRebuildRow> {
  return call(target, { method: "GET", subpath: `${BASE}/${encodeURIComponent(id)}` }, isSiteRebuildRow)
}

/** Ask for a rebuild now: the pending row fires without waiting for quiet. */
export function requestRebuild(target: DeployTarget): Promise<SiteRebuildRow> {
  return call(target, { method: "POST", subpath: BASE, body: {} }, isSiteRebuildRow)
}

/** Send the target a test request. Nothing is stored and no build is meant to start. */
export function testRebuildTarget(target: DeployTarget): Promise<SiteRebuildTestResult> {
  return call(target, { method: "POST", subpath: `${BASE}/test`, body: {} }, isSiteRebuildTestResult)
}

/** Clear the pause five failures in a row put on the trigger. */
export async function resumeRebuilds(target: DeployTarget): Promise<void> {
  await call(target, { method: "POST", subpath: `${BASE}/resume`, body: {} }, isSiteRebuildResumed)
}

/** The clock and pause `waitForRebuild` uses, so a test does not wait in real time. */
export interface WaitClock {
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const realClock: WaitClock = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) }

/**
 * Poll `id` until it is over (`deployed`, `failed`, `no_deploy` or `superseded`) and return that row,
 * or the last row seen when `limitMs` passes first. `onChange` hears each new status once.
 */
export async function waitForRebuild(
  target: DeployTarget,
  id: string,
  onChange: (row: SiteRebuildRow) => void,
  clock: WaitClock = realClock,
  limitMs: number = WAIT_LIMIT_MS,
): Promise<SiteRebuildRow> {
  const stopAt = clock.now() + limitMs
  let row = await getRebuild(target, id)
  let seen = ""
  for (;;) {
    if (row.status !== seen) onChange(row)
    seen = row.status
    if (isFinalSiteRebuild(row.status) || clock.now() >= stopAt) return row
    await clock.sleep(WAIT_POLL_MS)
    row = await getRebuild(target, id)
  }
}
