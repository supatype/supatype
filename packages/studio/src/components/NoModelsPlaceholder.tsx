import React from "react"
import { NoModelsGuideContext } from "../hooks/useNoModelsGuide.js"
import type { NoModelsSurface } from "../types.js"

/**
 * The zero-model state for a surface: the host's guide when it supplied one, otherwise Studio's
 * built-in text pointing at the push command. One component so every surface keeps the same
 * fallback and hosts only supply their guide once.
 */
export function NoModelsState({ surface }: { surface: NoModelsSurface }): React.ReactElement {
  const Guide = React.useContext(NoModelsGuideContext)
  if (Guide !== null) return <Guide surface={surface} />
  return (
    <div className="flex flex-col items-center justify-center h-64 text-center gap-1">
      <p className="text-muted-foreground text-sm">No models defined yet.</p>
      <p className="text-muted-foreground text-xs">
        Define your schema and run <code className="font-mono">supatype push</code> to create models.
      </p>
    </div>
  )
}
