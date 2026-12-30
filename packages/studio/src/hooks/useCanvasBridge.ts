import { useEffect, useMemo, useRef, useState } from "react"
import { editMessage, pathKey, recordKey, selectMessage, type BlockPath, type BridgeLocale, type BridgeMessage, type RecordRef } from "@supatype/client/bindings"
import type { FieldConfig, PatternConfig } from "../config.js"
import { seedPattern } from "../lib/block-patterns.js"
import { addableTypes, effectOf, insertEffect, insertEntriesEffect, selectionLive, type CanvasContext, type CanvasEffect, type CanvasSelection } from "../lib/canvas-actions.js"
import { markPageWrite } from "../lib/page-writes.js"
import { useAssetUrls } from "./useAssetUrls.js"
import { frameScale, useFrameBridge, type PreviewFrame } from "./useFrameBridge.js"

/** How long a page has to say `ready` before Studio concludes it has no bridge. */
export const BRIDGE_WAIT_MS = 3000

/** `waiting` until the page answers, `ready` once it has, `missing` when it never did in time. */
export type PageStatus = "waiting" | "ready" | "missing"

/** The record the canvas edits and the way back into the form. */
export interface CanvasRecord {
  modelName: string
  values: Record<string, unknown>
  locale: BridgeLocale
  /** The form's own change handler: every page edit goes through it. */
  onChange: (field: string, value: unknown) => void
}

export interface CanvasBridgeInput {
  frame: PreviewFrame
  record: CanvasRecord
  /** The model's fields, as the form shows them: blocks and rich text take block messages, text takes typing. */
  fields: readonly FieldConfig[]
  /** False for a reader: the page is not asked to draw handles, and its writes are refused. */
  canWrite: boolean
  /**
   * The one record on a page that has already said `ready`: only its marked elements are edited.
   * Absent for a frame that shows nothing but this record (Galley's Page mode).
   */
  editing?: RecordRef | undefined
}

/** A block the page asked to add: which field, and the path it should land at. */
export interface PendingAdd {
  field: string
  at: BlockPath
  /** Where the page asked for the picker, in Studio's viewport pixels; none when it did not say. */
  anchor?: { x: number; y: number }
}

export interface CanvasBridge {
  status: PageStatus
  /** The selected block, or null with none (or when the block it named is gone). */
  selection: CanvasSelection | null
  select: (selection: CanvasSelection | null) => void
  pendingAdd: PendingAdd | null
  /** Insert a block of this type where the page asked, through the form. */
  pickBlock: (typeName: string) => void
  /** Insert a pattern's blocks where the page asked, seeded for the default language. */
  pickPattern: (pattern: PatternConfig) => void
  cancelAdd: () => void
}

/** `selection` when its block still exists in the form, else null. */
function liveSelection(selection: CanvasSelection | null, ctx: CanvasContext): CanvasSelection | null {
  return selection !== null && selectionLive(selection, ctx) ? selection : null
}

/**
 * The page's point (viewport pixels inside the frame) as a point in Studio's viewport, by the frame's
 * own position and the size it is drawn at: a host may draw it smaller with a CSS transform.
 */
function inStudioViewport(frame: PreviewFrame, point: { x: number; y: number } | undefined): { x: number; y: number } | undefined {
  const element = frame.ref.current
  if (point === undefined || element === null) return undefined
  const rect = element.getBoundingClientRect()
  const scale = frameScale(element)
  return { x: rect.left + point.x * scale, y: rect.top + point.y * scale }
}

/** The values as the page is sent them: naming the one record edited, which a draft's values may not do. */
function useNamedValues(values: Record<string, unknown>, id: string | undefined): Record<string, unknown> {
  return useMemo(() => (id === undefined || values["id"] !== undefined ? values : { ...values, id }), [values, id])
}

/** Starts a timer whenever `key` changes while the page has not `answered`; `onTimeout` runs if it expires. */
function useBridgeTimeout(key: string, answered: boolean, onTimeout: () => void): void {
  const timeout = useRef(onTimeout)
  timeout.current = onTimeout
  useEffect(() => {
    if (answered) return undefined
    const timer = setTimeout(() => { timeout.current() }, BRIDGE_WAIT_MS)
    return () => { clearTimeout(timer) }
  }, [key, answered])
}

/** What the canvas has chosen and been asked, and how an effect of a page message is carried out. */
interface CanvasState {
  selection: CanvasSelection | null
  setChosen: (selection: CanvasSelection | null) => void
  pendingAdd: PendingAdd | null
  run: (effect: CanvasEffect) => void
  pickBlock: (typeName: string) => void
  pickPattern: (pattern: PatternConfig) => void
  cancelAdd: () => void
  /** The values, selection and change handler as of the latest render, for handlers that outlive one. */
  latest: { current: { ctx: CanvasContext; selection: CanvasSelection | null; onChange: CanvasRecord["onChange"] } }
}

function useCanvasState(ctx: CanvasContext, record: Pick<CanvasRecord, "onChange"> & { defaultLocale: string; frame: PreviewFrame }): CanvasState {
  const { defaultLocale, onChange, frame } = record
  const [chosen, setChosen] = useState<CanvasSelection | null>(null)
  const [pendingAdd, setPendingAdd] = useState<PendingAdd | null>(null)
  const selection = liveSelection(chosen, ctx)
  const latest = useRef({ ctx, selection, onChange })
  latest.current = { ctx, selection, onChange }

  const run = (effect: CanvasEffect): void => {
    if (effect.kind === "select") setChosen(effect.selection)
    else if (effect.kind === "add") {
      const anchor = inStudioViewport(frame, effect.point)
      setPendingAdd({ field: effect.field, at: effect.at, ...(anchor !== undefined && { anchor }) })
    }
    else {
      markPageWrite(effect.value)
      latest.current.onChange(effect.field, effect.value)
      if (effect.select !== "keep") setChosen(effect.select === null ? null : { field: effect.field, path: effect.select })
    }
  }
  const pickBlock = (typeName: string): void => {
    const effect = pendingAdd === null ? null : insertEffect(ctx, pendingAdd, typeName)
    setPendingAdd(null)
    if (effect !== null) run(effect)
  }
  const pickPattern = (pattern: PatternConfig): void => {
    const blockTypes = pendingAdd === null ? [] : addableTypes(ctx, pendingAdd)
    const entries = seedPattern(pattern, blockTypes, defaultLocale)
    const effect = pendingAdd === null ? null : insertEntriesEffect(ctx, pendingAdd, entries)
    setPendingAdd(null)
    if (effect !== null) run(effect)
  }
  return { selection, setChosen, pendingAdd, run, pickBlock, pickPattern, cancelAdd: () => { setPendingAdd(null) }, latest }
}

/**
 * Studio's end of the canvas: the frame's messages in, the form's changes out.
 *
 * The form holds the only copy of the record. A page message becomes a change to the form's value
 * through its own handler (`record.onChange`), the form re-renders, and the page is sent the new
 * record by the frame bridge. Nothing here keeps a second copy of the blocks.
 */
export function useCanvasBridge({ frame, record, fields, canWrite, editing }: CanvasBridgeInput): CanvasBridge {
  const [status, setStatus] = useState<PageStatus>(editing === undefined ? "waiting" : "ready")
  const state = useCanvasState({ fields, values: record.values, locale: record.locale.locale, canWrite }, { defaultLocale: record.locale.defaultLocale, onChange: record.onChange, frame })
  const { selection, latest } = state
  const sentField = useRef<string | null>(null)
  const handler = useRef<(message: BridgeMessage) => void>(() => undefined)
  const shown = useNamedValues(record.values, editing?.id)
  const post = useFrameBridge(frame, { modelName: record.modelName, values: shown, locale: record.locale }, (m) => { handler.current(m) })

  const assets = useAssetUrls(post, record.values)
  const tellSelection = (): void => {
    const field = latest.current.selection?.field ?? sentField.current
    if (field !== null) post(selectMessage(field, latest.current.selection?.path ?? null))
    sentField.current = latest.current.selection?.field ?? null
  }
  handler.current = (message) => {
    if (message.type !== "supatype:ready") {
      const effect = effectOf(message, latest.current.ctx)
      if (effect !== null) state.run(effect)
      return
    }
    setStatus("ready")
    assets.resend()
    if (canWrite) post(editMessage(true, editing))
    tellSelection()
  }

  useBridgeTimeout(frame.previewUrl, status === "ready", () => { setStatus((now) => (now === "ready" ? now : "missing")) })
  useEffect(() => { if (editing === undefined) setStatus("waiting") }, [frame.previewUrl])
  // A page already loaded will not ask again: tell it which record now, after the values above.
  // Editing stops with the record, before the next one's page link is mounted and says its own.
  useEffect(() => {
    if (editing === undefined || !canWrite) return undefined
    post(editMessage(true, editing))
    return () => { post(editMessage(false)) }
  }, [editing === undefined ? "" : recordKey(editing), canWrite])
  useEffect(() => { if (status === "ready") tellSelection() }, [selection?.field, selection === null ? "" : pathKey(selection.path)])

  return { status, selection, select: state.setChosen, pendingAdd: state.pendingAdd, pickBlock: state.pickBlock, pickPattern: state.pickPattern, cancelAdd: state.cancelAdd }
}
