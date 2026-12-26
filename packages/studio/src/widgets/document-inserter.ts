import { createContext, useContext, useEffect, useMemo, useRef } from "react"

/**
 * What a page's "+" opens. The rich text editor being written in says how to open its insert menu
 * while it has focus; with none focused, the first top-level blocks list says how to open its block
 * picker at the end. The button asks, and whichever applies opens.
 */
export interface DocumentInserter {
  /** Sets, or with null clears, the opener of the editor that has focus. */
  setFocused: (open: (() => void) | null) => void
  /** Adds an opener for the end of a list; returns the call that takes it away. Earlier ones win. */
  addFallback: (open: () => void) => () => void
  /** Opens the focused editor's insert menu, else the first list's picker. False when there is neither. */
  open: () => boolean
}

/** A fresh inserter that keeps its openers outside React state, so registering one never redraws the page. */
export function useDocumentInserterHost(): DocumentInserter {
  const focused = useRef<(() => void) | null>(null)
  const fallbacks = useRef<Array<() => void>>([])
  return useMemo<DocumentInserter>(() => ({
    setFocused: (open) => { focused.current = open },
    addFallback: (open) => {
      fallbacks.current.push(open)
      return () => { fallbacks.current = fallbacks.current.filter((candidate) => candidate !== open) }
    },
    open: () => {
      const open = focused.current ?? fallbacks.current[0]
      open?.()
      return open !== undefined
    },
  }), [])
}

export const DocumentInserterContext = createContext<DocumentInserter | null>(null)

/** The page's inserter, or null outside a page that has one. */
export function useDocumentInserter(): DocumentInserter | null {
  return useContext(DocumentInserterContext)
}

/** Offers `open` as the end of a list to the page's "+" for as long as the caller is mounted. */
export function useOfferInserter(open: (() => void) | null): void {
  const inserter = useDocumentInserter()
  const latest = useRef(open)
  useEffect(() => { latest.current = open })
  const offered = open !== null
  useEffect(() => {
    if (inserter === null || !offered) return
    return inserter.addFallback(() => { latest.current?.() })
  }, [inserter, offered])
}
