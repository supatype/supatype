import { useEffect, useRef, useState, type RefObject } from "react"
import type { SupatypeClient } from "@supatype/client"
import {
  draftRowsMessage,
  draftsMessage,
  parseBridgeMessage,
  parseDraftReadMessage,
  type DraftRead,
  type DraftTable,
} from "@supatype/client/bindings"
import type { ModelConfig } from "../config.js"
import { draftReader, type DraftSource, type ReadDrafts } from "../lib/draft-reader.js"
import { modelKeyColumns } from "../lib/list-order.js"
import { useAdminClient } from "./useAdminClient.js"
import { useAdminConfig } from "./useAdminConfig.js"
import { isFromFrame } from "./useFrameBridge.js"
import { requestPreviewLink, revokePreviewLink, type MintedPreviewLink } from "./usePreviewLinks.js"

/** How long a preview's link is asked to live. */
const LINK_SECONDS = 10 * 60
/** A link that would live longer than this is not kept. The extra minute allows for the two clocks. */
const LONGEST_MS = 61 * 60 * 1000
/** A new link is made this long before the one in use ends. */
const RENEW_MARGIN_MS = 60_000
/** The soonest a link is renewed or a renewal tried again, whatever the clocks say. */
const RETRY_MS = 30_000
/** How the server words a lifetime past the project's ceiling. */
const OVER_CEILING = "may live at most"

/** How the preview's drafts may be read, and whose may be shown. */
export interface PreviewDraftsAccess {
  /** The address the framed app reads the project at. */
  apiUrl: string
  /** The project's public key. */
  anonKey: string
  /** Every model that keeps drafts may be shown. */
  all: boolean
  /** Otherwise only these tables: the ones anyone may read, so that only unpublished wording is new. */
  publicTables: readonly string[]
}

export interface PreviewDraftsFrame {
  ref: RefObject<HTMLIFrameElement | null>
  /** The framed page's origin, the only one rows are ever posted to. */
  origin: string | null
  /** The person may edit the content the preview shows. */
  allowed: boolean
  /** Without it, nothing is offered. */
  access: PreviewDraftsAccess | undefined
}

function offeredTables(models: readonly ModelConfig[], access: PreviewDraftsAccess | undefined): DraftTable[] {
  if (access === undefined) return []
  return models
    .filter((model) => model.versions?.drafts === true && (access.all || access.publicTables.includes(model.tableName)))
    .map((model) => ({ table: model.tableName, key: modelKeyColumns(model) }))
}

function renewIn(expiresAt: string): number {
  const left = Date.parse(expiresAt) - Date.now()
  return Math.max(left - RENEW_MARGIN_MS, left / 2, RETRY_MS)
}

/** A short-lived project link; the project's own lifetime only where ten minutes is past its ceiling. */
async function shortLink(client: SupatypeClient): Promise<MintedPreviewLink> {
  try {
    return await requestPreviewLink(client, { scope: "project", ttl: LINK_SECONDS })
  } catch (err) {
    if (!(err instanceof Error && err.message.includes(OVER_CEILING))) throw err
    return requestPreviewLink(client, { scope: "project" })
  }
}

function withdraw(client: SupatypeClient, id: string, keepalive = false): void {
  revokePreviewLink(client, id, { keepalive }).catch((err: unknown) => console.warn("A preview link was not withdrawn:", err))
}

async function freshLink(client: SupatypeClient): Promise<MintedPreviewLink | null> {
  try {
    const link = await shortLink(client)
    if (Date.parse(link.expiresAt) - Date.now() <= LONGEST_MS) return link
    withdraw(client, link.id)
    return null
  } catch (err) {
    console.warn("No preview link was made:", err)
    return null
  }
}

/**
 * Holds a project preview link while the preview is open: makes one, makes the next before it ends
 * and withdraws each when it is done with, or when the page is left. `tell` hears the code in use,
 * undefined while one is being made, or null when none is given.
 */
class LinkKeeper {
  private held: MintedPreviewLink | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  /** Moves on when the link in hand is dropped: one still being made then is not wanted. */
  private round = 0
  private left = false

  constructor(
    private readonly client: SupatypeClient,
    private readonly tell: (code: string | null | undefined) => void,
  ) {
    window.addEventListener("pagehide", this.leave)
    window.addEventListener("pageshow", this.comeBack)
    void this.renew()
  }

  stop(): void {
    window.removeEventListener("pagehide", this.leave)
    window.removeEventListener("pageshow", this.comeBack)
    this.drop(false)
  }

  private async renew(): Promise<void> {
    const mine = this.round
    const link = await freshLink(this.client)
    if (mine !== this.round) {
      if (link !== null) withdraw(this.client, link.id, this.left)
    } else if (link !== null) this.hold(link)
    // Refused from the start: the preview stays as it was. A renewal that failed is tried again.
    else if (this.held === null) this.tell(null)
    else this.renewAfter(RETRY_MS)
  }

  private hold(link: MintedPreviewLink): void {
    const old = this.held
    this.held = link
    this.tell(link.code)
    if (old !== null) withdraw(this.client, old.id)
    this.renewAfter(renewIn(link.expiresAt))
  }

  private renewAfter(ms: number): void {
    this.timer = setTimeout(() => void this.renew(), ms)
  }

  private drop(keepalive: boolean): void {
    this.round += 1
    clearTimeout(this.timer)
    if (this.held !== null) withdraw(this.client, this.held.id, keepalive)
    this.held = null
  }

  private readonly leave = (): void => {
    this.left = true
    this.drop(true)
    this.tell(undefined)
  }

  /** A page brought back from the browser's cache carries on. */
  private readonly comeBack = (): void => {
    if (!this.left) return
    this.left = false
    void this.renew()
  }
}

/** The code to read drafts with: undefined while one is being made, null when there is to be none. */
function useProjectLink(wanted: boolean): string | null | undefined {
  const client = useAdminClient()
  const [code, setCode] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    if (!wanted) return undefined
    const keeper = new LinkKeeper(client, setCode)
    return () => {
      keeper.stop()
      setCode(undefined)
    }
  }, [wanted, client])
  return wanted ? code : null
}

/** Makes the page's read, where there is a link to make it with, and posts the answer to the page alone. */
async function reply(read: ReadDrafts, source: () => DraftSource | null, to: Window, origin: string, asked: DraftRead): Promise<void> {
  const from = source()
  const answer = from === null ? null : await read(from, asked)
  // What may be offered can change while the read is on its way.
  const offered = source()?.tables.includes(asked.table) === true
  to.postMessage(draftRowsMessage(asked.id, offered ? answer : null), origin)
}

/**
 * Shows the preview what is saved and not yet published: tells the framed page, at its own origin,
 * which tables have drafts to offer each time it says it is ready, and reads them for it. The preview
 * link stays in Studio. Nothing is minted where nothing is offered, and a refusal leaves the preview
 * showing what is published.
 */
export function usePreviewDrafts({ ref, origin, allowed, access }: PreviewDraftsFrame): void {
  const tables = offeredTables(useAdminConfig().models, access)
  const code = useProjectLink(allowed && tables.length > 0)
  const [read] = useState(draftReader)

  const send = useRef<() => void>(() => undefined)
  send.current = (): void => {
    // Until it is known what may be offered, the page is told nothing and keeps to its own wait.
    if (origin === null || access === undefined || code === undefined) return
    const drafts = code === null ? null : { apiUrl: access.apiUrl, tables }
    ref.current?.contentWindow?.postMessage(draftsMessage(drafts), origin)
  }
  const source = useRef<DraftSource | null>(null)
  source.current =
    typeof code === "string" && access !== undefined
      ? { apiUrl: access.apiUrl, anonKey: access.anonKey, code, tables: tables.map(({ table }) => table) }
      : null

  const offer = JSON.stringify([access?.apiUrl, tables])
  useEffect(() => { send.current() }, [code, origin, offer])
  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      const frame = ref.current?.contentWindow
      if (!frame || origin === null || !isFromFrame(event, frame, origin)) return
      if (parseBridgeMessage(event.data)?.type === "supatype:ready") send.current()
      const asked = parseDraftReadMessage(event.data)
      if (asked !== null) void reply(read, () => source.current, frame, origin, asked)
    }
    window.addEventListener("message", listener)
    return () => { window.removeEventListener("message", listener) }
  }, [ref, origin, read])
}
