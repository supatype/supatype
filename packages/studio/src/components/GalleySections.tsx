import React, { useState } from "react"
import { isJsonObject, safeParseJson } from "../lib/json.js"
import { cn } from "../lib/utils.js"
import { IconChevronDown } from "./icons.js"
import { DisclosureButton } from "./ui.js"

/** Whether a section is open, and how to open or close it. */
export interface OpenSections {
  /** Open or closed as the writer last left it; undefined where they never touched it. */
  chosen: (title: string) => boolean | undefined
  set: (title: string, open: boolean) => void
}

/** Each section the writer has opened or closed, by title. */
type Choices = Record<string, boolean>

const storageKey = (model: string): string => `supatype.studio.galley.sections.${model}`

function readChoices(model: string): Choices {
  try {
    const stored = safeParseJson(window.localStorage.getItem(storageKey(model)) ?? "{}")
    if (!isJsonObject(stored)) return {}
    return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"))
  } catch {
    // Storage the browser refuses to read: every section starts as it opens by default.
    return {}
  }
}

function writeChoices(model: string, choices: Choices): void {
  try {
    window.localStorage.setItem(storageKey(model), JSON.stringify(choices))
  } catch {
    // Storage that is full or refused: the choice lasts as long as the page.
  }
}

/** Which of a model's sidebar sections are open, remembered in this browser. */
export function useOpenSections(model: string): OpenSections {
  const [choices, setChoices] = useState(() => readChoices(model))
  return {
    chosen: (title) => choices[title],
    set: (title, open) => {
      const next = { ...choices, [title]: open }
      setChoices(next)
      writeChoices(model, next)
    },
  }
}

/**
 * A collapsible group of the sidebar, closed at first unless `defaultOpen`. Its content stays
 * mounted while closed, so a slug or derived field in it keeps following its source. `hasError`
 * holds it open over a refused field.
 */
export function GalleySection({ title, sections, defaultOpen = false, hasError = false, children }: {
  title: string
  sections: OpenSections
  defaultOpen?: boolean
  hasError?: boolean
  children: React.ReactNode
}): React.ReactElement {
  const open = hasError || (sections.chosen(title) ?? defaultOpen)
  return (
    <section data-sidebar-section={title} className="border-b border-border pb-2">
      <DisclosureButton open={open} className="rounded-md px-1 py-1.5" onClick={() => { sections.set(title, !open) }}>
        <span className="st-edit-sidebar-title flex-1">{title}</span>
        <span className={cn("text-muted-foreground transition-transform", open && "rotate-180")}><IconChevronDown size={14} /></span>
      </DisclosureButton>
      <div className={cn("flex flex-col gap-3 pt-2", !open && "hidden")}>{children}</div>
    </section>
  )
}
