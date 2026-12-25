"use client"

import React from "react"
import { useLivePreview } from "@supatype/react"
import { Article } from "../../article"
import { Blocks } from "../../blocks"
import { StudioBridge } from "../../studio-bridge"
import { localized } from "@/lib/localized"
import type { TableRow } from "@supatype/client"
type Page = TableRow<"page">

/**
 * The saved draft, replaced live while somebody types in Studio.
 *
 * `initialData` is what the server read. When this page is open in Studio's preview pane with Live
 * Preview on, the editor posts its form state here on every keystroke and `data` becomes that
 * instead. Nothing has been saved, and there is nothing in the database to read.
 *
 * `model` matters: without it, any model's preview stream would land here, so editing a Talk would
 * repaint this page with a Talk's fields.
 *
 * `studioOrigin` matters too. This page has no `<SupatypeProvider>` to take the API URL from, and
 * Studio is served at `/studio/` on that URL. Without it, the hook trusts no sender and every
 * keystroke is ignored, rather than letting any page that frames this one repaint it.
 *
 * `initial` is null on a bare `/preview/<slug>`, which is how Galley's Page mode opens the page: the
 * editor has the record in its form and sends it all, so there is no draft to read and no preview
 * code to hold. Until that arrives the page says what it is waiting for.
 *
 * `<StudioBridge>` is what makes this the editor's page too: it answers Studio and draws the block
 * handles when Studio turns editing on. `useLivePreview` receives the values; the bridge sends the
 * editor's actions back.
 *
 * Studio runs on the project's own address locally, so that is the origin both trust by default. On
 * Supatype Cloud, Studio has an address of its own: set `NEXT_PUBLIC_SUPATYPE_STUDIO_ORIGIN` to it.
 */
const STUDIO_ORIGIN = process.env["NEXT_PUBLIC_SUPATYPE_STUDIO_ORIGIN"]

export function LivePage({ initial, apiUrl, locale }: { initial: Page | null; apiUrl: string; locale: string }): React.ReactElement {
  const studioOrigin = STUDIO_ORIGIN ?? apiUrl
  const live = useLivePreview<Page | null>({ initialData: initial, model: "Page", studioOrigin })
  return (
    <>
      <StudioBridge studioOrigin={studioOrigin} />
      {live.data === null ? <WaitingForRecord /> : <PageView page={live.data} isPreview={live.isPreview} locale={live.locale ?? locale} />}
    </>
  )
}

/** Nothing saved to read and nothing sent yet: the page says what it is waiting for. */
function WaitingForRecord(): React.ReactElement {
  return (
    <section>
      <h1>This page needs a preview link</h1>
      <p className="ks-muted">
        Open the page in Studio and use <b>Share a preview</b>. With Live Preview enabled, the
        editor also streams unsaved edits into this route as you type.
      </p>
    </section>
  )
}

function PageView({ page, isPreview, locale }: { page: Page; isPreview: boolean; locale: string }): React.ReactElement {
  return (
    <article>
      <div className={isPreview ? "ks-banner ks-banner--live" : "ks-banner"}>
        {isPreview
          ? "Live: these are unsaved keystrokes from the Studio tab, not the database."
          : "Draft: this is the saved draft, not what readers see."}
      </div>
      <h1>{localized(page.title, locale) ?? "Untitled"}</h1>
      {page.summary !== null && <p className="ks-lede">{page.summary}</p>}
      <Blocks blocks={page.body} locale={locale} />
      <Article content={page.article} locale={locale} />
    </article>
  )
}
