/**
 * The sites a rich text `embed` node may frame, and how each is framed. An embed is saved as the
 * address an editor pasted and the provider it is on: `{ type: "embed", version: 1, url, provider }`.
 * The frame's address is always built here from that, never printed as saved, so a document cannot
 * point a frame at a page of its own choosing, and nothing it holds runs as a script.
 */

/** Every provider an embed can name. */
export const EMBED_PROVIDERS = ["youtube", "vimeo", "codesandbox"] as const

export type EmbedProvider = (typeof EMBED_PROVIDERS)[number]

/**
 * A saved embed: the pasted address, the provider it is on, and an optional caption. The caption is
 * plain text, left out when there is none, and belongs to the document's locale like any other words.
 */
export interface SerializedEmbedNode {
  type: "embed"
  version: 1
  url: string
  provider: string
  caption?: string
  [key: string]: unknown
}

/** What each provider is called, for a person reading it. */
export const EMBED_PROVIDER_NAMES: Readonly<Record<EmbedProvider, string>> = {
  youtube: "YouTube",
  vimeo: "Vimeo",
  codesandbox: "CodeSandbox",
}

function httpsUrl(url: string): URL | undefined {
  try {
    const parsed = new URL(url.trim())
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : undefined
  } catch {
    return undefined
  }
}

const onHost = (url: URL, ...hosts: string[]): boolean =>
  hosts.some((host) => url.hostname === host || url.hostname === `www.${host}` || url.hostname === `m.${host}`)

const YOUTUBE_ID = /^[\w-]{11}$/

function youtubeFrame(url: URL): string | undefined {
  const fromPath = /^\/(?:embed|shorts|live)\/([^/]+)/.exec(url.pathname)?.[1]
  const id = onHost(url, "youtu.be") ? url.pathname.slice(1).split("/")[0] : (url.searchParams.get("v") ?? fromPath)
  if (!onHost(url, "youtube.com", "youtu.be", "youtube-nocookie.com") || id === undefined || !YOUTUBE_ID.test(id)) return undefined
  return `https://www.youtube-nocookie.com/embed/${id}`
}

const VIMEO_HASH = /^[0-9a-f]+$/i

/** A Vimeo frame. An unlisted video's hash, from its path or its `h`, is kept: the player needs it. */
function vimeoFrame(url: URL): string | undefined {
  const [, id, pathHash] = /^\/(?:video\/)?(\d+)(?:\/([^/]+))?\/?$/.exec(url.pathname) ?? []
  if (!onHost(url, "vimeo.com", "player.vimeo.com") || id === undefined) return undefined
  const hash = url.searchParams.get("h") ?? pathHash
  return `https://player.vimeo.com/video/${id}${hash !== undefined && VIMEO_HASH.test(hash) ? `?h=${hash}` : ""}`
}

function codeSandboxFrame(url: URL): string | undefined {
  const id = /^\/(?:s|embed|p\/sandbox|p\/devbox)\/([\w-]+)(?:\/|$)/.exec(url.pathname)?.[1]
  if (!onHost(url, "codesandbox.io") || id === undefined) return undefined
  return `https://codesandbox.io/embed/${id}`
}

const FRAMES: Readonly<Record<EmbedProvider, (url: URL) => string | undefined>> = {
  youtube: youtubeFrame,
  vimeo: vimeoFrame,
  codesandbox: codeSandboxFrame,
}

export function isEmbedProvider(value: string): value is EmbedProvider {
  return EMBED_PROVIDERS.some((provider) => provider === value)
}

/**
 * The address to frame for `url` on `provider`, built on the provider's own embed host, or
 * undefined when `url` is not a page of that provider's.
 */
export function embedFrameUrl(url: string, provider: string): string | undefined {
  const parsed = httpsUrl(url)
  return parsed !== undefined && isEmbedProvider(provider) ? FRAMES[provider](parsed) : undefined
}

/** Each provider's frame address, as `embedFrameUrl` builds it, and the page it frames. */
const PAGES: readonly { frame: RegExp; page: (match: RegExpExecArray) => string }[] = [
  { frame: /^https:\/\/www\.youtube-nocookie\.com\/embed\/([\w-]{11})$/, page: ([, id]) => `https://www.youtube.com/watch?v=${id}` },
  { frame: /^https:\/\/player\.vimeo\.com\/video\/(\d+)(?:\?h=([0-9a-f]+))?$/i, page: ([, id, hash]) => `https://vimeo.com/${id}${hash === undefined ? "" : `/${hash}`}` },
  { frame: /^https:\/\/codesandbox\.io\/embed\/([\w-]+)$/, page: ([, id]) => `https://codesandbox.io/s/${id}` },
]

/**
 * The provider's own page for a frame address `embedFrameUrl` built, or undefined for any other
 * address. For a client with no frame to play in, such as a phone app, which opens the page instead.
 */
export function embedPageUrl(frameSrc: string): string | undefined {
  for (const { frame, page } of PAGES) {
    const match = frame.exec(frameSrc)
    if (match !== null) return page(match)
  }
  return undefined
}

/** The provider `url` is a page of, among `allowed`, or undefined when it is none of them. */
export function embedProviderOf(url: string, allowed: readonly string[] = EMBED_PROVIDERS): EmbedProvider | undefined {
  return EMBED_PROVIDERS.find((provider) => allowed.includes(provider) && embedFrameUrl(url, provider) !== undefined)
}
