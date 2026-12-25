import React, { useEffect, useMemo } from "react"
import { RichText, fieldProps, useLivePreview } from "@supatype/react"
import { createBridge } from "@supatype/visual-editor"
import { DEMO_MODEL, sampleRecord } from "../sample-document.js"
import { Blocks } from "./blocks.js"
import { documentOf, textOf } from "./values.js"

/** Lets the editor framing this page draw its handles and type into the marked text. */
function useStudioBridge(studioOrigin: string): void {
  useEffect(() => {
    const bridge = createBridge({ studioOrigin })
    return () => { bridge.destroy() }
  }, [studioOrigin])
}

/**
 * The demo record as a web page, the way a project's own site would render it: the saved record at
 * first, then whatever the editor holds as it is typed.
 */
export function SitePage(): React.ReactElement {
  const studioOrigin = window.location.origin
  const initialData = useMemo(sampleRecord, [])
  const { data } = useLivePreview({ initialData, model: DEMO_MODEL.name, studioOrigin })
  useStudioBridge(studioOrigin)
  return (
    <main className="page">
      <header className="masthead">
        <p className="eyebrow">Supatype Studio</p>
        <h1 {...fieldProps("title")}>{textOf(data, "title")}</h1>
        <p className="summary" {...fieldProps("summary")}>{textOf(data, "summary")}</p>
      </header>
      <Blocks blocks={data["body"]} />
      <footer className="footnote">
        <RichText field="footnote" content={documentOf(data["footnote"])} />
      </footer>
    </main>
  )
}
