import React, { useEffect } from "react"
import { BlockInspectorProvider, useBlockInspector } from "./block-inspector.js"

/** Lets go of the inspected block whenever `resetKey` changes, so no block outlives the record, language or view it was picked in. */
function InspectorReset({ resetKey }: { resetKey: string }): null {
  const { inspect } = useBlockInspector()
  useEffect(() => {
    inspect(null)
  }, [resetKey, inspect])
  return null
}

/** One block inspector for a record editor: its fields and canvas share it, and it empties when `resetKey` changes. */
export function InspectorScope({ resetKey, children }: { resetKey: string; children: React.ReactNode }): React.ReactElement {
  return (
    <BlockInspectorProvider>
      <InspectorReset resetKey={resetKey} />
      {children}
    </BlockInspectorProvider>
  )
}
