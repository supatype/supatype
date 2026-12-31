import React, { createContext, useContext, useEffect, useState } from "react"

/** One entry of a host page's list: a click selects it, where Studio's own entries go to an address. */
export interface SectionPanelItem {
  id: string
  label: string
  selected: boolean
  onSelect: () => void
}

export interface SectionPanelContent {
  title: string
  /** A button beside the title, as Storage has for a new bucket. */
  action?: { label: string; onClick: () => void }
  items: readonly SectionPanelItem[]
  /** The icon every entry shows when the panel is closed to icons. Without one the panel stays open. */
  icon?: string
  /** Shown in place of the items when there are none. */
  empty: string
}

const ContentContext = createContext<SectionPanelContent | null>(null)
/** Apart from the content, so the page that sets it is not drawn again for having done so. */
const SetContentContext = createContext<(content: SectionPanelContent | null) => void>(() => undefined)

export function SectionPanelProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [content, setContent] = useState<SectionPanelContent | null>(null)
  return (
    <SetContentContext.Provider value={setContent}>
      <ContentContext.Provider value={content}>{children}</ContentContext.Provider>
    </SetContentContext.Provider>
  )
}

/** What the page on screen has put in the section panel, or null when it has put nothing there. */
export const useSectionPanelContent = (): SectionPanelContent | null => useContext(ContentContext)

/**
 * Puts a host page's own list in the section panel, the menu beside the page that Database and Models use,
 * for as long as this is mounted. Draws nothing where it stands. Memoise `content`.
 */
export function SectionPanel({ content }: { content: SectionPanelContent }): null {
  const setContent = useContext(SetContentContext)
  useEffect(() => { setContent(content) }, [content, setContent])
  useEffect(() => () => { setContent(null) }, [setContent])
  return null
}
