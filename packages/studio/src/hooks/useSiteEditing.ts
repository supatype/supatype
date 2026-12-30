import { useEffect, useRef, useState, type RefObject } from "react"
import { useNavigate } from "react-router-dom"
import {
  browseMessage,
  originOf,
  parseBridgeMessage,
  recordSavedMessage,
  type BridgeMessage,
  type RecordRef,
} from "@supatype/client/bindings"
import type { GlobalConfig, ModelConfig } from "../config.js"
import type { RecordDraft } from "../lib/duplicate-record.js"
import { useAdminConfig } from "./useAdminConfig.js"
import { useContentWriteOffered } from "./useContentWriteOffered.js"
import { usePreviewDrafts, type PreviewDraftsAccess } from "./usePreviewDrafts.js"
import { frameScale, isFromFrame, useFramePost, type PreviewFrame } from "./useFrameBridge.js"
import type { WrittenChange } from "./useRecordEditor.js"
import { useStudioCapability } from "./useStudioCapability.js"

/** What the host is told after a save, publish, discard, create or delete from the site. */
export interface SiteChange {
  /** The model's or global's name in the schema. */
  model: string
  /** Absent for a global. */
  recordId?: string
  title: string
  /** The labels of the fields changed, never their values; empty for a publish or a delete. */
  fields: string[]
}

export interface SiteEditingOptions {
  /** The host's preview frame and the address it shows; a null address while there is no preview. */
  frame: { ref: RefObject<HTMLIFrameElement | null>; previewUrl: string | null }
  /** False turns browsing off and closes the panel. */
  enabled?: boolean | undefined
  /** The site is live to visitors: a model without drafts then says "Visitors see this now". */
  live: boolean
  /**
   * How the preview's drafts may be read. Given, the page is offered what is saved and not yet
   * published (`usePreviewDrafts`), which takes a preview whose own script is `drafts.js`.
   */
  drafts?: PreviewDraftsAccess | undefined
  onSaved?: ((change: SiteChange) => void) | undefined
  /** "Open in full editor", given the record's Studio route. Studio navigates there when absent. */
  onOpenFull?: ((path: string) => void) | undefined
}

/** What the panel is showing: a record or a new one, a global, or a name Studio does not know. */
export interface SiteTarget {
  /** Changes with every opening, so the panel starts afresh. */
  seq: number
  /** The model as the page names it, which is what the page is told back. */
  name: string
  recordId: string | undefined
  model?: ModelConfig | undefined
  global?: GlobalConfig | undefined
  /** A new record's starting values, where its links still have to be saved. */
  draft?: RecordDraft | undefined
}

/** The field a click on the page was on; `at` changes with every click. */
export interface Wanted {
  field: string
  at: number
}

/** How the panel's open record is left: saved (true), or holding something that cannot be. */
export interface OpenRecordHandle {
  leave: () => Promise<boolean>
  forget: () => void
}

/** What {@link SiteRecordPanel} works from. A host does not read it. */
export interface SitePanelState {
  target: SiteTarget | null
  frame: PreviewFrame
  live: boolean
  /** The field the page's click was on, to be shown in the panel. */
  wanted: Wanted | null
  handle: { current: OpenRecordHandle | null }
  /** The question asked before something that cannot be saved is left, while it is asked. */
  asking: boolean
  confirmLeave: () => void
  cancelLeave: () => void
  add: (model: ModelConfig, name: string) => void
  /** `about` became record `id`; ignored once the panel has moved on. */
  created: (about: SiteTarget, id: string, draft?: RecordDraft) => void
  deleted: (about: SiteTarget) => void
  written: (target: SiteTarget, change: WrittenChange) => void
  titled: (title: string) => void
  openPath: (path: string) => void
}

export interface SiteEditing {
  /** The person may write content and the framed page has said it can offer its records. */
  available: boolean
  /** What the panel shows, or null. */
  open: { model: string; recordId?: string; title: string } | null
  /** Saves what is waiting and closes; asks first when something cannot be saved. */
  close: () => void
  panel: SitePanelState
}

/** The model or global a page means by `name`: its schema name or its table's, in any case. */
function subjectNamed(
  config: { models: ModelConfig[]; globals: GlobalConfig[] },
  { model: name, id }: RecordRef,
): { model?: ModelConfig; global?: GlobalConfig } {
  const wanted = name.toLowerCase()
  const named = (subject: { name: string; tableName: string }): boolean =>
    subject.name.toLowerCase() === wanted || subject.tableName.toLowerCase() === wanted
  const model = id === undefined ? undefined : config.models.find(named)
  if (model !== undefined) return { model }
  const global = config.globals.find(named)
  return global === undefined ? {} : { global }
}

/** The same record, however the page named its model. */
function isOpen(target: SiteTarget, config: Parameters<typeof subjectNamed>[0], record: RecordRef): boolean {
  const { model, global } = subjectNamed(config, record)
  if (model !== undefined) return target.model === model && target.recordId === record.id
  if (global !== undefined) return target.global === global
  return target.name === record.model && target.recordId === record.id
}

interface Switching {
  target: SiteTarget | null
  latest: { current: SiteTarget | null }
  handle: { current: OpenRecordHandle | null }
  asking: boolean
  /** Leave what is open (saving it) for `next`; asks where it cannot be saved. */
  go: (next: Omit<SiteTarget, "seq"> | null) => void
  /** Stay on what is open: a switch or a close still waiting is called off. */
  stay: () => void
  /** Show `next` without saving or asking: the record open was just created or deleted. */
  show: (next: Omit<SiteTarget, "seq"> | null) => void
  confirmLeave: () => void
  cancelLeave: () => void
}

/** Which record the panel holds, and leaving one for another without losing or crossing anything. */
function useSwitching(): Switching {
  const [target, setTarget] = useState<SiteTarget | null>(null)
  const [asking, setAsking] = useState<{ next: Omit<SiteTarget, "seq"> | null } | null>(null)
  const latest = useRef<SiteTarget | null>(null)
  const handle = useRef<OpenRecordHandle | null>(null)
  const turn = useRef(0)
  const seq = useRef(0)

  const show = (next: Omit<SiteTarget, "seq"> | null): void => {
    handle.current = null
    latest.current = next === null ? null : { ...next, seq: ++seq.current }
    setTarget(latest.current)
    setAsking(null)
  }
  const go = (next: Omit<SiteTarget, "seq"> | null): void => {
    const mine = ++turn.current
    setAsking(null)
    const leaving = handle.current
    if (leaving === null) {
      show(next)
      return
    }
    void leaving.leave().then((saved) => {
      // A later choice has taken over while this one's save was on its way.
      if (mine !== turn.current) return
      if (saved) show(next)
      else setAsking({ next })
    })
  }
  const stay = (): void => {
    turn.current += 1
    setAsking(null)
  }
  return {
    target, latest, handle, go, show, stay,
    asking: asking !== null,
    confirmLeave: () => {
      if (asking === null) return
      handle.current?.forget()
      show(asking.next)
    },
    cancelLeave: () => { setAsking(null) },
  }
}

/** Calls `tell` with the size the frame is drawn at, now and each time that changes. */
function followScale(element: HTMLIFrameElement | null, tell: (scale: number) => void): () => void {
  if (element === null) return () => undefined
  let told = frameScale(element)
  tell(told)
  if (typeof ResizeObserver === "undefined") return () => undefined
  const observer = new ResizeObserver(() => {
    const scale = frameScale(element)
    if (scale === told) return
    told = scale
    tell(scale)
  })
  observer.observe(element)
  return () => { observer.disconnect() }
}

/** Offers browsing to the page, and hears the record the person picks on it. True once the page offers its records. */
function useBrowsing(
  frame: PreviewFrame & { origin: string | null },
  allowed: boolean,
  opened: (record: RecordRef, field: string | undefined) => void,
): boolean {
  const post = useFramePost(frame.ref, frame.origin)
  const latest = useRef({ post, opened, allowed })
  latest.current = { post, opened, allowed }
  // The origin of the page that said so, so another address starts unknown again.
  const [offering, setOffering] = useState<string | null>(null)
  // Each page that loads is a frame to follow anew: the host may have replaced it.
  const [loads, setLoads] = useState(0)

  useEffect(() => {
    const listener = (event: MessageEvent): void => {
      if (!isFromFrame(event, frame.ref.current?.contentWindow, frame.origin)) return
      const message = parseBridgeMessage(event.data)
      if (message === null) return
      if (message.type === "supatype:ready") {
        setOffering(message.records === true ? frame.origin : null)
        setLoads((count) => count + 1)
      }
      if (!latest.current.allowed) return
      if (message.type === "supatype:record-open") latest.current.opened(message.record, message.field)
    }
    window.addEventListener("message", listener)
    return () => { window.removeEventListener("message", listener) }
  }, [frame.ref, frame.origin])

  // A page that loaded before browsing was allowed has already said it is ready.
  useEffect(() => {
    if (!allowed) return undefined
    return followScale(frame.ref.current, (scale) => { latest.current.post(browseMessage(true, scale)) })
  }, [allowed, frame.origin, loads])
  useEffect(() => {
    if (!allowed) return undefined
    return () => { latest.current.post(browseMessage(false)) }
  }, [allowed, frame.origin])
  return frame.origin !== null && offering === frame.origin
}

/** The record the page last picked, opened or (where it already is) just pointed into again. */
function useOpening(switching: Switching, setWanted: (wanted: Wanted | null) => void): (record: RecordRef, field: string | undefined) => void {
  const config = useAdminConfig()
  const marks = useRef(0)
  return (record, field) => {
    setWanted(field === undefined ? null : { field, at: ++marks.current })
    const open = switching.latest.current
    // Another field of the record already open: nothing is read again or dropped.
    if (open !== null && isOpen(open, config, record)) {
      switching.stay()
      return
    }
    switching.go({ name: record.model, recordId: record.id, ...subjectNamed(config, record) })
  }
}

/** Turned off, or the preview gone: what waits to be saved is saved first, and what cannot be is asked about. */
function useClosingWhenDisallowed({ latest, go, stay }: Switching, allowed: boolean): void {
  useEffect(() => {
    if (allowed) stay()
    else if (latest.current !== null) go(null)
  }, [allowed])
}

/** Tells the page and the host what a write changed. */
function useReporting(post: (message: BridgeMessage) => void, onSaved: SiteEditingOptions["onSaved"]): SitePanelState["written"] {
  return (about, { recordId, names, labels, title }) => {
    post(recordSavedMessage({ model: about.name, ...(recordId !== undefined && { id: recordId }) }, names))
    const model = about.model?.name ?? about.global?.name ?? about.name
    onSaved?.({ model, ...(recordId !== undefined && { recordId }), title, fields: labels })
  }
}

/** What is open, under the title its own form gives it once it has read it. */
function useOpenRecord({ target, latest }: Switching): { open: SiteEditing["open"]; titled: SitePanelState["titled"] } {
  const [title, setTitle] = useState<{ seq: number; title: string } | null>(null)
  const titled = (next: string): void => {
    const seq = latest.current?.seq
    if (seq !== undefined) setTitle((now) => (now?.seq === seq && now.title === next ? now : { seq, title: next }))
  }
  if (target === null) return { open: null, titled }
  const label = target.model?.label ?? target.global?.label ?? target.name
  return {
    open: {
      model: target.model?.name ?? target.global?.name ?? target.name,
      ...(target.recordId !== undefined && { recordId: target.recordId }),
      title: title?.seq === target.seq ? title.title : label,
    },
    titled,
  }
}

/** The changes of record the panel itself asks for: a new one, one just created, one just deleted. */
function panelMoves({ go, show, latest }: Switching, setWanted: (wanted: null) => void): Pick<SitePanelState, "add" | "created" | "deleted"> {
  return {
    add: (model, name) => { setWanted(null); go({ name, recordId: undefined, model }) },
    created: (about, id, draft) => {
      if (latest.current?.seq === about.seq) show({ name: about.name, recordId: id, model: about.model, draft })
    },
    deleted: (about) => { if (latest.current?.seq === about.seq) show(null) },
  }
}

/** The preview's address and origin, and whether this person may edit what it shows. */
function useEditablePreview(previewAddress: string | null, enabled: boolean): { previewUrl: string; origin: string | null; allowed: boolean } {
  const canWrite = useContentWriteOffered()
  const { settled } = useStudioCapability()
  const previewUrl = previewAddress ?? ""
  const origin = previewUrl === "" || typeof window === "undefined" ? null : originOf(previewUrl, window.location.href)
  return { previewUrl, origin, allowed: enabled && canWrite && settled && origin !== null }
}

/**
 * Editing a project's content on its own site, shown in a host's frame: the page outlines what shows
 * saved content, a click opens that record in {@link SiteRecordPanel} beside the frame, words are
 * typed into on the page, and everything saves by itself. Someone who cannot write content is offered
 * nothing. Call it inside Studio (it reads the project's client, config and locale), and keep the
 * panel mounted while `open` is not null.
 */
export function useSiteEditing({ frame, enabled = true, live, drafts, onSaved, onOpenFull }: SiteEditingOptions): SiteEditing {
  const navigate = useNavigate()
  const { previewUrl, origin, allowed } = useEditablePreview(frame.previewUrl, enabled)
  const [wanted, setWanted] = useState<Wanted | null>(null)
  const post = useFramePost(frame.ref, origin)
  const switching = useSwitching()
  const opened = useOpening(switching, setWanted)
  const offering = useBrowsing({ ref: frame.ref, previewUrl, origin }, allowed, opened)
  usePreviewDrafts({ ref: frame.ref, origin, allowed, access: drafts })
  useClosingWhenDisallowed(switching, allowed)
  const written = useReporting(post, onSaved)
  const { open, titled } = useOpenRecord(switching)
  return {
    available: allowed && offering,
    open,
    close: () => { switching.go(null) },
    panel: {
      target: switching.target,
      frame: { ref: frame.ref, previewUrl },
      live,
      wanted,
      handle: switching.handle,
      asking: switching.asking,
      confirmLeave: switching.confirmLeave,
      cancelLeave: switching.cancelLeave,
      ...panelMoves(switching, setWanted),
      written,
      titled,
      openPath: onOpenFull ?? ((path) => { void navigate(path) }),
    },
  }
}
