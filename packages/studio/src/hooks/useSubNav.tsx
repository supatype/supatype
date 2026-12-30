import React, { createContext, useContext, useLayoutEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { cn } from "../lib/utils.js"
import { TextLink, type TextLinkProps } from "../components/ui.js"

interface SubNavPlace {
  /** Whether a page on screen fills the row. */
  filled: boolean
  setFilled: (filled: boolean) => void
  /** The element in the row that the page's entries are drawn in, once it is there. */
  place: HTMLElement | null
  setPlace: (place: HTMLElement | null) => void
}

const SubNavContext = createContext<SubNavPlace | null>(null)

export function SubNavProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [filled, setFilled] = useState(false)
  const [place, setPlace] = useState<HTMLElement | null>(null)
  const value = useMemo(() => ({ filled, setFilled, place, setPlace }), [filled, place])
  return <SubNavContext.Provider value={value}>{children}</SubNavContext.Provider>
}

/** Where the menu row draws a page's own entries, or null while no page fills it. */
export function useSubNavPlace(): SubNavPlace["setPlace"] | null {
  const nav = useContext(SubNavContext)
  return nav?.filled === true ? nav.setPlace : null
}

/** One entry of the third menu row. With `href` it is a link, without it is a button. */
export function SubNavItem({ active = false, children, ...props }: { active?: boolean } & TextLinkProps): React.ReactElement {
  return (
    <TextLink
      {...props}
      tone="muted"
      aria-current={active ? "page" : undefined}
      className={cn("relative h-10 rounded-none px-3 text-[13px] whitespace-nowrap", active && "text-foreground font-medium")}
    >
      {children}
      {active && <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary" />}
    </TextLink>
  )
}

/**
 * Puts a host page's own entries in the third menu row, where Models and Logs have their tabs, for as
 * long as this is mounted. `actions` sit at the row's far end. Outside Studio's shell, which has no
 * such row, they are drawn where this stands.
 */
export function SubNav({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }): React.ReactElement | null {
  const nav = useContext(SubNavContext)
  const setFilled = nav?.setFilled
  useLayoutEffect(() => {
    setFilled?.(true)
    return () => { setFilled?.(false) }
  }, [setFilled])
  const entries = (
    <>
      {children}
      {actions !== undefined && <div className="ml-auto flex h-full items-center gap-0.5 pl-4">{actions}</div>}
    </>
  )
  if (nav === null) return <div className="flex flex-wrap items-center gap-0.5">{entries}</div>
  return nav.place === null ? null : createPortal(entries, nav.place)
}
