import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { MemoryRouter } from "react-router-dom"
import { InspectorScope } from "../components/InspectorScope.js"
import { ModeSwitch } from "../components/ModeSwitch.js"
import { SupatypeIcon } from "../components/SupatypeLogo.js"
import { Button, ButtonLink, Card } from "../components/ui.js"
import type { Publishing } from "../components/PublishBar.js"
import { AdminClientContext } from "../hooks/useAdminClient.js"
import { AdminConfigContext } from "../hooks/useAdminConfig.js"
import { surfaceChoices, type EditSurface } from "../hooks/useEditViewMode.js"
import { LocaleContext, type LocaleState } from "../hooks/useLocale.js"
import { PatternModelContext } from "../hooks/usePatterns.js"
import { modelSubject } from "../lib/galley-subject.js"
import { describePanel } from "../lib/publish-panel.js"
import { WHOLE_RECORD, type PublishingState } from "../lib/publishing.js"
import { GalleyView, type GalleyBar, type GalleySurface } from "../views/GalleyView.js"
import type { RecordForm } from "../components/record-form.js"
import { demoClient } from "./demo-client.js"
import type { DemoSiteLinks } from "./site-links.js"
import { DEMO_CONFIG, DEMO_LOCALE, DEMO_META_FIELDS, DEMO_MODEL, sampleRecord } from "./sample-document.js"

/** What the demo says when something would be written: it is a demo, so nothing is. */
export const DEMO_SAVE_NOTICE = "This is a demo, so nothing was saved. Sign up to keep your work."

const ENGLISH: LocaleState = { currentLocale: DEMO_LOCALE, defaultLocale: DEMO_LOCALE, locales: [{ code: DEMO_LOCALE, label: "English" }], setLocale: () => undefined }

/** The sample record has a page of its own, so all three views are offered. */
const SWITCHER = { label: "Editing view", items: surfaceChoices({ galley: true, page: true }) }

/** The sample site page, found beside the demo document, so the demo works from any folder. */
function sitePageUrl(): string {
  return new URL("./demo-site.html", window.location.href).href
}

/** How long the notice stays up. */
const NOTICE_MS = 4000

/** Whether the browser lets an element go full screen. False where there is no Fullscreen API. */
function fullscreenOffered(): boolean {
  return typeof document !== "undefined" && document.fullscreenEnabled === true
}

/** Whether `box` is the element on screen full size, kept in step with the browser. */
function useFullscreen(box: React.RefObject<HTMLElement | null>): { on: boolean; toggle: () => void } {
  const [on, setOn] = useState(false)
  useEffect(() => {
    const sync = (): void => { setOn(document.fullscreenElement !== null && document.fullscreenElement === box.current) }
    document.addEventListener("fullscreenchange", sync)
    return () => { document.removeEventListener("fullscreenchange", sync) }
  }, [box])
  const toggle = useCallback(() => {
    const target = box.current
    if (target === null) return
    if (document.fullscreenElement === target) void document.exitFullscreen()
    else void target.requestFullscreen()
  }, [box])
  return { on, toggle }
}

/** A message that clears itself after a few seconds. */
function useNotice(): { notice: string | null; say: (message: string) => void } {
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (notice === null) return undefined
    const timer = setTimeout(() => { setNotice(null) }, NOTICE_MS)
    return () => { clearTimeout(timer) }
  }, [notice])
  return { notice, say: setNotice }
}

interface StripProps {
  onReset: () => void
  fullscreen: { on: boolean; toggle: () => void }
  site: DemoSiteLinks | undefined
}

/** The mark, linking back to the host site's page about Galley. */
function HomeLink({ href }: { href: string }): React.ReactElement {
  return (
    <ButtonLink size="sm" variant="ghost" className="shrink-0" href={href} target="_top">
      <SupatypeIcon size={16} />
      Galley
    </ButtonLink>
  )
}

/** The host site's docs and sign up, in the frame's own bar. */
function SiteActions({ site }: { site: DemoSiteLinks }): React.ReactElement {
  return (
    <>
      <ButtonLink size="sm" href={site.docs} target="_top">Read the docs</ButtonLink>
      <ButtonLink size="sm" variant="primary" href={site.signup} target="_top">Start free</ButtonLink>
    </>
  )
}

/** The one line above the editor: the host's links when it names them, what the demo is, and Reset and full screen. */
function DemoStrip({ onReset, fullscreen, site }: StripProps): React.ReactElement {
  return (
    <div data-demo-strip className="flex items-center justify-between gap-3 whitespace-nowrap border-b border-border px-4 py-1.5 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-3">
        {site !== undefined && <HomeLink href={site.home} />}
        <span className="hidden min-w-0 truncate sm:block">Live demo. Nothing you do here is saved.</span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <Button size="sm" onClick={onReset}>Reset</Button>
        {fullscreenOffered() && <Button size="sm" className="max-sm:hidden" onClick={fullscreen.toggle}>{fullscreen.on ? "Exit full screen" : "Full screen"}</Button>}
        {site !== undefined && <SiteActions site={site} />}
      </span>
    </div>
  )
}

/** The sample record has never been published, which is what gives Publish something to do. */
const NEVER_PUBLISHED: PublishingState = {
  versions: [], newest: null, hasPendingDraft: false, locales: { [WHOLE_RECORD]: "absent" }, liveAt: {}, scheduledAt: {}, discardTo: null,
}

const DEMO_PANEL = describePanel({ locales: [WHOLE_RECORD], state: NEVER_PUBLISHED, dirty: false, creating: false, editing: null, labels: {} })

/** The publishing Galley draws, held here instead of in a project: every act only calls `refuse`. */
function demoPublishing(title: string, refuse: () => void): Publishing {
  return {
    view: { panel: DEMO_PANEL, title, locales: [], busy: false, saving: false, error: null },
    actions: { publish: refuse, schedule: refuse, cancelSchedule: refuse, discard: refuse, unpublish: refuse, saveDraft: refuse, viewChanges: refuse },
    record: { model: DEMO_MODEL, recordId: "demo", title },
    toHistory: refuse,
    share: <Button size="sm" onClick={refuse}>Share a preview</Button>,
  }
}

/** The form Galley edits: the sample model's fields over the record held in state. */
function formFor(values: Record<string, unknown>, onChange: (name: string, value: unknown) => void): RecordForm {
  return {
    fields: DEMO_MODEL.fields,
    values,
    onChange,
    keyColumns: [],
    currentLocale: DEMO_LOCALE,
    defaultLocale: DEMO_LOCALE,
    recordSyncKey: "demo",
    slugFollowSource: false,
  }
}

/** The record in React state, the view it is shown in, and what Galley needs to draw both. */
function useDemoRecord(): { form: RecordForm; surface: EditSurface; shown: GalleySurface; views: React.ReactNode } {
  const [values, setValues] = useState(sampleRecord)
  const [surface, setSurface] = useState<EditSurface>("page")
  const onChange = useCallback((name: string, value: unknown) => { setValues((prev) => ({ ...prev, [name]: value })) }, [])
  const shown: GalleySurface = surface === "page" ? { kind: "page", previewUrl: sitePageUrl() } : { kind: surface }
  const views = <ModeSwitch switcher={SWITCHER} value={surface} onChange={setSurface} />
  return { form: formFor(values, onChange), surface, shown, views }
}

/** The editor over the demo record, remounted by Reset so it starts from nothing selected. */
function DemoEditor({ say }: { say: (message: string) => void }): React.ReactElement {
  const { form, surface, shown, views } = useDemoRecord()
  const refuse = (): void => { say(DEMO_SAVE_NOTICE) }
  const bar: GalleyBar = { views, onSave: refuse, saving: false, savedAt: null }
  const publishing = demoPublishing(String(form.values["title"] ?? ""), refuse)
  const sidebar = { metaFields: DEMO_META_FIELDS, onDuplicate: refuse, onDelete: refuse }
  return (
    <InspectorScope resetKey={surface}>
      <GalleyView subject={modelSubject(DEMO_MODEL)} form={form} bar={bar} sidebar={sidebar} publishing={publishing} surface={shown} editing={{ kind: "record", unsaved: false }} />
    </InspectorScope>
  )
}

/** What the editor reads from its host: routing, the model, the language, patterns and storage, all local. */
function DemoProviders({ say, children }: { say: (message: string) => void; children: React.ReactNode }): React.ReactElement {
  const client = useMemo(() => demoClient(() => { say(DEMO_SAVE_NOTICE) }), [say])
  return (
    <MemoryRouter>
      <AdminClientContext.Provider value={client}>
        <AdminConfigContext.Provider value={DEMO_CONFIG}>
          <LocaleContext.Provider value={ENGLISH}>
            <PatternModelContext.Provider value={DEMO_MODEL.name}>{children}</PatternModelContext.Provider>
          </LocaleContext.Provider>
        </AdminConfigContext.Provider>
      </AdminClientContext.Provider>
    </MemoryRouter>
  )
}

/**
 * Galley on a sample page, in a box of its own: the real layout (title, blocks, rich text, Record
 * and Block sidebar, floating toolbars, inserters, drag, and the Page / Blocks / Form switch) with no backend behind it. The record
 * lives in state, Reset puts the sample back, and Save, Publish, Duplicate and Delete only say this is a demo. It
 * fills the height its parent gives it and never takes over the host page.
 */
export function GalleyDemo({ site }: { site?: DemoSiteLinks | undefined }): React.ReactElement {
  const box = useRef<HTMLDivElement>(null)
  const [epoch, setEpoch] = useState(0)
  const fullscreen = useFullscreen(box)
  const { notice, say } = useNotice()
  return (
    <div ref={box} data-galley-demo className="relative flex h-full min-h-0 flex-col bg-background text-foreground">
      <DemoStrip site={site} onReset={() => { setEpoch(epoch + 1); say("The sample page is back.") }} fullscreen={fullscreen} />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <DemoProviders say={say}>
          <DemoEditor key={epoch} say={say} />
        </DemoProviders>
      </div>
      {notice !== null && (
        <Card role="status" className="absolute bottom-12 left-1/2 z-[60] -translate-x-1/2 px-4 py-2 text-sm shadow-lg">{notice}</Card>
      )}
    </div>
  )
}
