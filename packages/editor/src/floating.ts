import React, { useLayoutEffect, useState } from "react"

/** The space kept between a floating panel and the window's edge, in pixels. */
export const WINDOW_GAP = 8
/** Less room than this on both sides of an anchor is too little to read a panel in. */
const MIN_ROOM = 120

/** What a panel is placed by, on the window: where it starts under its anchor, where it ends over it, and its left edge. */
export interface AnchorEdges { below: number; above: number; left: number }

/** A panel's natural size, in pixels. */
interface Size { width: number; height: number }

/** Where a panel goes, with the height it is held to when it fits on neither side of its anchor. */
export interface Placement { top: number; left: number; maxHeight?: number }

/**
 * The page's width on the window, without a classic scrollbar. A box fixed by `right` is measured
 * from here, not from `innerWidth`, which counts the scrollbar.
 */
export function viewportWidth(): number {
  return document.documentElement.clientWidth || window.innerWidth
}

/** `value` held between the window's near edge and `highest`; the near edge wins when both cannot be kept. */
const within = (value: number, highest: number): number => Math.max(WINDOW_GAP, Math.min(value, highest))

/**
 * Under the anchor, else over it, else on the side with more room at that side's height. An anchor
 * that leaves too little room on both sides (one as tall as the window) is covered instead.
 */
function verticalPlace({ below, above }: AnchorEdges, height: number): { top: number; maxHeight?: number } {
  const bottom = window.innerHeight - WINDOW_GAP
  if (height <= bottom - below) return { top: within(below, bottom - height) }
  if (height <= above - WINDOW_GAP) return { top: within(above - height, bottom - height) }
  const under = bottom - below
  const over = above - WINDOW_GAP
  const room = Math.max(under, over)
  if (room < MIN_ROOM) {
    const held = Math.min(height, bottom - WINDOW_GAP)
    return { top: within(below, bottom - held), ...(held < height && { maxHeight: held }) }
  }
  return { top: under >= over ? below : WINDOW_GAP, maxHeight: room }
}

/** Where a panel of `size` goes beside the anchor, never past the window's edges. */
export function placeFloating(edges: AnchorEdges, size: Size): Placement {
  const left = within(edges.left, viewportWidth() - size.width - WINDOW_GAP)
  return { left, ...verticalPlace(edges, size.height) }
}

/** The size `panel` would be if this module held it to no height; its own stylesheet still applies. */
function naturalSize(panel: HTMLElement): Size {
  const { maxHeight } = panel.style
  const scrolled = panel.scrollTop
  panel.style.maxHeight = ""
  const { width, height } = panel.getBoundingClientRect()
  panel.style.maxHeight = maxHeight
  panel.scrollTop = scrolled
  return { width, height }
}

const samePlace = (a: Placement, b: Placement): boolean => a.top === b.top && a.left === b.left && a.maxHeight === b.maxHeight

/** Runs `measure` when the page scrolls, the window resizes or `panel` changes size. Scrolling inside the panel moves nothing. */
function followPage(panel: HTMLElement, measure: () => void): () => void {
  const onScroll = (event: Event): void => { if (!event.composedPath().includes(panel)) measure() }
  const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
  resized?.observe(panel)
  window.addEventListener("scroll", onScroll, true)
  window.addEventListener("resize", measure)
  return () => {
    resized?.disconnect()
    window.removeEventListener("scroll", onScroll, true)
    window.removeEventListener("resize", measure)
  }
}

/**
 * The style that holds a floating panel beside its anchor, measured before the page is painted so
 * it never shows in the wrong place. `find` gives the panel and `edges` the anchor, or null once
 * there is none to follow. Both must keep their identity between renders.
 */
export function useFloatingPlace(find: () => Element | null | undefined, edges: () => AnchorEdges | null): React.CSSProperties {
  const [place, setPlace] = useState<Placement>({ top: 0, left: 0 })
  useLayoutEffect(() => {
    const panel = find()
    if (!(panel instanceof window.HTMLElement)) return
    const measure = (): void => {
      const at = edges()
      if (at === null) return
      const next = placeFloating(at, naturalSize(panel))
      setPlace((current) => (samePlace(current, next) ? current : next))
    }
    measure()
    return followPage(panel, measure)
  }, [find, edges])
  const { top, left, maxHeight } = place
  return { position: "fixed", zIndex: 50, top, left, ...(maxHeight !== undefined && { maxHeight, overflowY: "auto" }) }
}
