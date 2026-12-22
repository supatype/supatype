"use client"

import { useEffect } from "react"
import { createBridge } from "@supatype/visual-editor"

/**
 * Lets Studio's canvas edit this page in place.
 *
 * Studio frames the page, the bridge says `ready`, and when Studio turns editing on it draws the
 * handles on whatever `blocksProps` and `blockProps` marked in `blocks.tsx`. It does nothing
 * outside a frame, so a reader never sees it. `studioOrigin` is the one origin it believes: Studio
 * is served at `/studio/` on the API URL, and nothing else may drive this page.
 */
export function StudioBridge({ studioOrigin }: { studioOrigin: string }): null {
  useEffect(() => {
    const bridge = createBridge({ studioOrigin })
    return () => { bridge.destroy() }
  }, [studioOrigin])
  return null
}
