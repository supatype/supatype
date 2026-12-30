import React, { useLayoutEffect } from "react"
import { cn } from "../lib/utils.js"
import { useFollowLatest } from "../hooks/useFollowLatest.js"
import { Button } from "./ui.js"

export interface FollowScrollProps {
  /** Names the entries, newest first. A new array says the content has grown. */
  entries: readonly string[]
  /** Say how many entries arrived while the reader was scrolled away. */
  counted?: boolean
  /** A change of this goes to the newest entry wherever the reader is, as after they send something themselves. */
  returnOn?: number
  /** Sizes the area, which is as tall as its content until something here or around it holds it. */
  className?: string
  children: React.ReactNode
}

/**
 * A scroll area with its newest entry at the bottom, which it follows until the reader scrolls up. A
 * button then takes them back. Used for a log or a chat.
 */
export function FollowScroll({ entries, counted = false, returnOn, className, children }: FollowScrollProps): React.ReactElement {
  const { scrollerRef, following, unseen, onScroll, jumpToLatest } = useFollowLatest(entries)
  useLayoutEffect(jumpToLatest, [jumpToLatest, returnOn])
  return (
    <div data-ui="follow-scroll" className={cn("relative flex min-h-0 flex-col", className)}>
      <div ref={scrollerRef} data-follow-scroller="" onScroll={onScroll} className="min-h-0 flex-auto overflow-y-auto">{children}</div>
      {!following && (
        <Button variant="primary" size="xs" className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-lg" onClick={jumpToLatest}>
          {counted && unseen > 0 ? `Jump to latest (${unseen} new)` : "Jump to latest"}
        </Button>
      )}
    </div>
  )
}
