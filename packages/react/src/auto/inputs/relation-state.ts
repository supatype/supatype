import { useState, useEffect, useCallback, useRef, type Dispatch, type KeyboardEvent, type RefObject, type SetStateAction } from "react"
import type { AnyDatabase } from "@supatype/client"
import { useSupatype } from "../../context.js"
import type { InputFieldConfig } from "./contract.js"
import { findModel, useModels } from "./hooks/use-models.js"
import {
  inferAuthUserRelation,
  recordOptions,
  resolveDisplays,
  truncateId,
  type RecordSource,
  type RelationDisplay,
  type RelationOption,
} from "./lib/relation-data.js"

/** Where a relation field's records come from, and how the picker searches and labels them. */
export interface RelationTarget {
  /** The table the field links to, as the schema wrote it. */
  rawTarget: string
  /** True for a link to a person who signs in: the app cannot list those, so the input asks for an id. */
  isAuthUser: boolean
  source: RecordSource
  isMulti: boolean
  searchPlaceholder: string
}

export function useRelationTarget(config: InputFieldConfig): RelationTarget {
  const models = useModels()
  const rawTarget = config.options?.target ?? ""
  const model = findModel(models, rawTarget)
  const table = model?.tableName ?? rawTarget
  const key = model?.primaryKey[0]
  return {
    rawTarget,
    isAuthUser: inferAuthUserRelation(rawTarget, config.name, config.label),
    // Paged in order of the model's key so an offset means the same rows on every request; a table
    // no model describes pages by `ctid`, the row's physical position.
    source: { table, displayField: config.options?.displayField ?? "name", idKey: key ?? "id", orderKey: key ?? "ctid" },
    isMulti: config.widget === "multirelation",
    searchPlaceholder: `Search ${config.label.toLowerCase()}…`,
  }
}

/** How each picked or listed record reads, by id, and the ids still being looked up. */
export interface RelationDisplays {
  displayMap: Record<string, RelationDisplay>
  resolvingIds: Set<string>
  mergeDisplay: (entries: Record<string, RelationDisplay>) => void
  setResolvingIds: Dispatch<SetStateAction<Set<string>>>
}

export function useRelationDisplays(): RelationDisplays {
  const [displayMap, setDisplayMap] = useState<Record<string, RelationDisplay>>({})
  const [resolvingIds, setResolvingIds] = useState<Set<string>>(new Set())
  const mergeDisplay = useCallback((entries: Record<string, RelationDisplay>) => {
    setDisplayMap((prev) => ({ ...prev, ...entries }))
  }, [])
  return { displayMap, resolvingIds, mergeDisplay, setResolvingIds }
}

/** The label of every picked id the picker has not shown yet, looked up whenever the picked ids change. */
export function useResolvedSelection(target: RelationTarget, selectedIds: string[], displays: RelationDisplays): void {
  const client = useSupatype<AnyDatabase>()
  const { displayMap, mergeDisplay, setResolvingIds } = displays
  const selectedKey = selectedIds.join(",")
  const { table, displayField, idKey } = target.source
  useEffect(() => {
    const unresolved = selectedIds.filter((id) => id && !displayMap[id])
    if (!unresolved.length || target.isAuthUser || !table) return
    setResolvingIds((prev) => new Set([...prev, ...unresolved]))
    void (async () => {
      try {
        mergeDisplay(await resolveDisplays(client, target.source, unresolved))
      } finally {
        setResolvingIds((prev) => {
          const next = new Set(prev)
          unresolved.forEach((id) => next.delete(id))
          return next
        })
      }
    })()
  }, [selectedKey, table, displayField, idKey, target.isAuthUser])
}

/** The options listed for the search, a page at a time, and how to ask for the next page. */
export interface RelationOptions {
  options: RelationOption[]
  more: boolean
  loading: boolean
  /** Why the list is empty when the server refused it, in the server's words. */
  error: string | null
  loadMore: () => void
}

export function useRelationOptions(target: RelationTarget, search: { open: boolean; term: string }, mergeDisplay: RelationDisplays["mergeDisplay"]): RelationOptions {
  const client = useSupatype<AnyDatabase>()
  const [options, setOptions] = useState<RelationOption[]>([])
  const [at, setAt] = useState<{ page: number; more: boolean; error: string | null }>({ page: 0, more: false, error: null })
  const [loading, setLoading] = useState(false)
  const { source } = target

  /** Page `page` of the options matching `term`: the first replaces the list, later ones extend it. */
  const fetchOptions = useCallback(async (term: string, page: number) => {
    if (!source.table) return
    // Only a new search blanks the list; loading more keeps what is shown.
    if (page === 0) setLoading(true)
    try {
      const next = await recordOptions(client, source, term, page)
      setOptions((prev) => (page === 0 ? next.items : [...prev, ...next.items]))
      setAt({ page, more: next.more, error: next.error })
      mergeDisplay(Object.fromEntries(next.items.map((o) => [o.id, { label: o.label, initials: o.initials }])))
    } finally {
      setLoading(false)
    }
  }, [client, source.table, source.displayField, source.idKey, source.orderKey, mergeDisplay])

  useEffect(() => {
    if (!search.open) return
    const t = setTimeout(() => { void fetchOptions(search.term, 0) }, search.term ? 200 : 0)
    return () => clearTimeout(t)
  }, [search.open, search.term, fetchOptions])

  return { options, more: at.more, loading, error: at.error, loadMore: () => { void fetchOptions(search.term, at.page + 1) } }
}

/** The label a picked id shows before, and instead of, a record that could not be read. */
export function fallbackDisplay(id: string, resolving: boolean): RelationDisplay {
  return resolving ? { label: "Loading…", initials: "…" } : { label: truncateId(id), initials: "?" }
}

/** Whether the picker is open, what is typed in its search, and the elements it moves focus between. */
export interface PickerState {
  open: boolean
  term: string
  setTerm: (term: string) => void
  openPicker: () => void
  closePicker: () => void
  pickerRef: RefObject<HTMLDivElement | null>
  searchRef: RefObject<HTMLInputElement | null>
  triggerRef: RefObject<HTMLElement | null>
  /** Escape closes the picker and puts focus back on what opened it. */
  onKeyDown: (e: KeyboardEvent) => void
}

/** Focuses the search as the picker opens, and the trigger after Escape closes it. */
function usePickerFocus(open: boolean, refs: { searchRef: RefObject<HTMLInputElement | null>; triggerRef: RefObject<HTMLElement | null> }, returnFocus: RefObject<boolean>): void {
  useEffect(() => {
    if (open) {
      setTimeout(() => refs.searchRef.current?.focus(), 40)
    } else if (returnFocus.current) {
      returnFocus.current = false
      refs.triggerRef.current?.focus()
    }
  }, [open])
}

/** Closes the picker on a mouse press anywhere outside it. */
function useClickAway(open: boolean, pickerRef: RefObject<HTMLDivElement | null>, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      const clicked = e.target
      if (pickerRef.current && !(clicked instanceof Node && pickerRef.current.contains(clicked))) close()
    }
    document.addEventListener("mousedown", onDown)
    return () => document.removeEventListener("mousedown", onDown)
  }, [open])
}

export function usePicker(readOnly: boolean): PickerState {
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState("")
  const pickerRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLElement>(null)
  const returnFocus = useRef(false)
  const closePicker = (): void => { setOpen(false); setTerm("") }
  const openPicker = (): void => { if (!readOnly) { setOpen(true); setTerm("") } }
  usePickerFocus(open, { searchRef, triggerRef }, returnFocus)
  useClickAway(open, pickerRef, closePicker)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !open) return
    e.preventDefault()
    e.stopPropagation()
    returnFocus.current = true
    closePicker()
  }
  return { open, term, setTerm, openPicker, closePicker, pickerRef, searchRef, triggerRef, onKeyDown }
}
