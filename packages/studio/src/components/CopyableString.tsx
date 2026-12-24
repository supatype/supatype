import React from "react"
import { Button, CodeBlock } from "./ui.js"
import { useCopyToClipboard } from "../hooks/useCopyToClipboard.js"

/** A labelled value in a code block, with a button that copies it. */
export function CopyableString({ label, value }: { label: string; value: string }): React.ReactElement {
  const { copied, copy } = useCopyToClipboard()
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.8rem] text-muted-foreground">{label}</span>
        <Button size="xs" onClick={() => copy(value)} aria-label={`Copy ${label.toLowerCase()}`}>
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <CodeBlock className="text-xs whitespace-pre-wrap break-all">{value}</CodeBlock>
    </div>
  )
}
