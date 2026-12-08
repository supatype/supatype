import React from "react"
import { type FieldInputProps, boxProps, describedByOf, errorId, inputId } from "./contract.js"
import { cn, useAutoParts } from "../parts.js"
import { durationMsOf, formatDuration, parseDuration } from "@supatype/common/record-checks"
import { useFieldDraft } from "./hooks/use-field-draft.js"
import { FieldError } from "../field-error.js"
import { Root } from "../root.js"

/**
 * Editor for a `Duration` field, stored as `{ ms }`: one text box that reads `1h 30m`, `90m`,
 * `1:30:00` or `45s`, and shows the stored value back as `1h 30m`. The rules for what it accepts
 * live with the parser in `lib/duration.ts`.
 *
 * Text it cannot read is handed to the form as typed, not dropped, so the save check refuses it
 * instead of the previous value being saved as if the edit had worked.
 */

/** The text a stored value shows as. A value of the wrong shape is shown raw rather than hidden. */
function textOf(value: unknown): string {
  const ms = durationMsOf(value)
  if (ms !== null) return formatDuration(ms)
  if (value === null || value === undefined) return ""
  return typeof value === "string" ? value : JSON.stringify(value)
}

/** The form value for some typed text: `{ ms }`, null when blank, or the text itself when unreadable. */
function valueOf(text: string): unknown {
  const parsed = parseDuration(text)
  if (!parsed.ok) return text
  return parsed.ms === null ? null : { ms: parsed.ms }
}

export function DurationInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { Input } = useAutoParts()
  const { draft, setDraft, update } = useFieldDraft(value, onChange, textOf)
  const parsed = parseDuration(draft)
  const problem = parsed.ok ? null : parsed.message
  const messageId = `${errorId(config)}-duration`

  return (
    <Root className={className} base="flex flex-col">
      <Input
        id={inputId(config)}
        className={classNames?.control}
        value={draft}
        placeholder="e.g. 1h 30m, 90m or 1:30:00"
        readOnly={readOnly}
        required={config.required}
        {...boxProps(props)}
        aria-invalid={problem !== null || props.error !== undefined}
        aria-describedby={describedByOf(props, problem !== null ? messageId : undefined)}
        onChange={(e) => update(e.target.value, valueOf(e.target.value))}
        // Once the editor leaves the box, show what was understood: `90m` becomes `1h 30m`.
        onBlur={() => { if (parsed.ok && parsed.ms !== null) setDraft(formatDuration(parsed.ms)) }}
      />
      {problem !== null && <FieldError id={messageId} className={classNames?.error}>{problem}</FieldError>}
    </Root>
  )
}
