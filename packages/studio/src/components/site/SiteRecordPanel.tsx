import React from "react"
import type { SiteEditing } from "../../hooks/useSiteEditing.js"
import { ElevatedNoticeProvider } from "../ElevatedModeBanner.js"
import { LeaveUnsavedQuestion } from "../LeaveUnsavedQuestion.js"
import { SiteGlobalBody } from "./SiteGlobalBody.js"
import { SitePanelMessage } from "./SitePanelHead.js"
import { SiteRecordBody } from "./SiteRecordBody.js"

/**
 * The panel beside a host's frame for what was picked on the site, or nothing while nothing is open.
 * It fills the column it is given and fits one 320px wide. Keep it mounted while `site.open` is set:
 * unmounting it saves what can be saved and closes the page's link to the record.
 */
export function SiteRecordPanel({ site }: { site: SiteEditing }): React.ReactElement | null {
  const { panel, close } = site
  const { target } = panel
  if (target === null) return null
  return (
    <>
      <section aria-label="Edit what is on your site" className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-y-auto bg-card">
        {/* Its own notice, so full access is said in the panel's head: the page's banner would move what is beside it. */}
        <ElevatedNoticeProvider>
          <SiteBody key={target.seq} site={site} />
        </ElevatedNoticeProvider>
      </section>
      {panel.asking && (
        <LeaveUnsavedQuestion what={site.open?.title ?? "This"} act={panel.confirmLeave} onClose={panel.cancelLeave} />
      )}
    </>
  )
}

function SiteBody({ site: { panel, close } }: { site: SiteEditing }): React.ReactElement | null {
  const { target } = panel
  if (target === null) return null
  if (target.model !== undefined) return <SiteRecordBody panel={panel} target={target} model={target.model} close={close} />
  if (target.global !== undefined) return <SiteGlobalBody panel={panel} target={target} global={target.global} close={close} />
  return (
    <SitePanelMessage heading={target.name} close={close}>
      This cannot be edited here: there is nothing called {target.name} in this project&apos;s content.
    </SitePanelMessage>
  )
}
