import React from "react"
import { DestructiveAnswers, Dialog } from "./ui.js"

/** Asked before leaving unsaved edits. `what` starts the sentence: "This post", or a global's name. */
export function LeaveUnsavedQuestion({ what, act, onClose }: { what: string; act: () => void; onClose: () => void }): React.ReactElement {
  return (
    <Dialog title="Leave without saving?" role="alertdialog" actions={<DestructiveAnswers label="Leave without saving" act={act} onClose={onClose} />}>
      <p>{what} has changes nobody has saved. Leaving drops them.</p>
    </Dialog>
  )
}
