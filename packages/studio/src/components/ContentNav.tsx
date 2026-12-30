import React, { useMemo } from "react"
import type { AdminConfig } from "../config.js"
import { useAdminConfig } from "../hooks/useAdminConfig.js"
import { useStudioNavigate, useStudioPath } from "../hooks/usePlaces.js"
import { SectionPanel, type SectionPanelContent } from "../hooks/useSectionPanel.js"

/** Every model and global, by the address that edits it. */
export function contentEntries(config: AdminConfig): Array<{ label: string; path: string }> {
  return [
    ...config.models.map((m) => ({ label: m.labelPlural, path: `/models/${m.name}` })),
    ...config.globals.map((g) => ({ label: g.label, path: `/models/globals/${g.name}` })),
  ]
}

/** What there is to edit, in the menu beside a host's page that shows Studio's content pages. */
export function ContentNav(): React.ReactElement {
  const config = useAdminConfig()
  const navigate = useStudioNavigate()
  const here = useStudioPath()
  const content = useMemo((): SectionPanelContent => ({
    title: "Content",
    icon: "text",
    empty: "Nothing to edit yet",
    items: contentEntries(config).map(({ label, path }) => ({
      id: path,
      label,
      selected: here === path || here.startsWith(`${path}/`),
      onSelect: () => { navigate(path) },
    })),
  }), [config, here, navigate])
  return <SectionPanel content={content} />
}
