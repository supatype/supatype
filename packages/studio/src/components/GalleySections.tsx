import React, { useState } from "react"
import { safeParseJson } from "../lib/json.js"
import { cn } from "../lib/utils.js"
import { IconChevronDown } from "./icons.js"
import { DisclosureButton } from "./ui.js"

/** Whether a section is open, and how to flip it. */
export interface OpenSections {
  isOpen: (title: string) => boolean
  toggle: (title: string) => void
}

const storageKey = (model: string): string => `supatype.studio.galley.sections.${model}`

function readOpen(model: string): string[] {
  try {
    const stored = safeParseJson(window.localStorage.getItem(storageKey(model)) ?? "[]")
    return Array.isArray(stored) ? stored.filter((title): title is string => typeof title === "string") : []
  } catch {
    // Storage the browser refuses to read: every section starts closed.
    return []
  }
}

function writeOpen(model: string, open: readonly string[]): void {
  try {
    window.localStorage.setItem(storageKey(model), JSON.stringify(open))
  } catch {
    // Storage that is full or refused: the choice lasts as long as the page.
  }
}

/** Which of a model's sidebar sections are open, all closed at first and remembered in this browser. */
export function useOpenSections(model: string): OpenSections {
  const [open, setOpen] = useState(() => readOpen(model))
  return {
    isOpen: (title) => open.includes(title),
    toggle: (title) => {
      const next = open.includes(title) ? open.filter((t) => t !== title) : [...open, title]
      setOpen(next)
      writeOpen(model, next)
    },
  }
}

/**
 * A collapsible group of the sidebar. Its content stays mounted while closed, so a slug or derived
 * field in it keeps following its source. `hasError` holds it open over a refused field.
 */
export function GalleySection({ title, sections, hasError = false, children }: {
  title: string
  sections: OpenSections
  hasError?: boolean
  children: React.ReactNode
}): React.ReactElement {
  const open = hasError || sections.isOpen(title)
  return (
    <section data-sidebar-section={title} className="border-b border-border pb-2">
      <DisclosureButton open={open} className="rounded-md px-1 py-1.5" onClick={() => { sections.toggle(title) }}>
        <span className="st-edit-sidebar-title flex-1">{title}</span>
        <span className={cn("text-muted-foreground transition-transform", open && "rotate-180")}><IconChevronDown size={14} /></span>
      </DisclosureButton>
      <div className={cn("flex flex-col gap-3 pt-2", !open && "hidden")}>{children}</div>
    </section>
  )
}
