/** Types for release-state.mjs, which says what each name does. */
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>
export type Env = Record<string, string | undefined>
export type CdnState = "publish" | "point" | "done"
export type DigestOf = (tag: string) => Promise<string | undefined>

export interface LatestFlags {
  latest: boolean
  minor: boolean
  dockerLatest: boolean
}

export interface ImageState {
  state: "build" | "retag" | "done"
  retag: string[]
}

export interface PlanInput {
  version: string
  tags: string[]
  packages: string[]
  fetcher: Fetcher
  env: Env
}

export const IMAGES: Record<string, string>
export function latestFlags(version: string, tags: string[]): LatestFlags
export function npmTag(version: string, tags: string[]): string
export function ask(fetcher: Fetcher, url: string, init?: RequestInit, delayMs?: number): Promise<Response>
export function cdnState(component: string, version: string, moveLatest: boolean, fetcher: Fetcher): Promise<CdnState>
export function npmState(names: string[], version: string, fetcher: Fetcher): Promise<"publish" | "done">
export function tagReader(image: string, fetcher: Fetcher, env: Env): Promise<DigestOf>
export function imageState(version: string, flags: Pick<LatestFlags, "minor" | "dockerLatest">, digestOf: DigestOf): Promise<ImageState>
export function releasePlan(input: PlanInput): Promise<Record<string, string | boolean>>
export function latestJson(component: string, version: string, date: string): string
export function download(component: string, version: string, dir: string, fetcher: Fetcher): Promise<void>
