import React, { useState } from "react"
import { type FieldInputProps } from "./contract.js"
import { useInputParts, type InputParts } from "./parts.js"
import { Root } from "./field-parts.js"

const STATUSES = ["draft", "published", "scheduled", "archived"] as const
type PublishStatus = typeof STATUSES[number]

const STATUS_TRANSITIONS: Record<PublishStatus, PublishStatus[]> = {
  draft: ["published", "scheduled"],
  published: ["archived", "draft"],
  scheduled: ["draft", "published"],
  archived: ["draft"],
}

type BadgeVariant = NonNullable<React.ComponentProps<InputParts["Badge"]>["variant"]>

const STATUS_BADGES: Record<PublishStatus, BadgeVariant> = {
  draft: "warning",
  published: "success",
  scheduled: "info",
  archived: "outline",
}

function statusAction(to: PublishStatus): string {
  if (to === "published") return "Publish"
  if (to === "draft") return "Unpublish"
  if (to === "archived") return "Archive"
  return "Schedule"
}

/** A publishing status as a badge, with a button for each status it may move to. */
export function PublishInput({ value, onChange, readOnly, className, classNames }: FieldInputProps): React.ReactElement {
  const { Badge, Button } = useInputParts()
  const currentStatus = STATUSES.find((status) => status === value) ?? "draft"

  return (
    <Root className={className}>
      <div className="mb-3 flex items-center gap-3">
        <Badge variant={STATUS_BADGES[currentStatus]}>{currentStatus}</Badge>
      </div>
      {!readOnly && (
        <div className="flex flex-wrap gap-1">
          {STATUS_TRANSITIONS[currentStatus].map((status) => (
            <Button key={status} type="button" variant="secondary" size="xs" className={classNames?.button} onClick={() => { onChange(status) }}>
              {statusAction(status)}
            </Button>
          ))}
          {currentStatus === "draft" && <ScheduleInput onSchedule={() => { onChange("scheduled") }} classNames={classNames} />}
        </div>
      )}
    </Root>
  )
}

function ScheduleInput({ onSchedule, classNames }: { onSchedule: (date: string) => void; classNames: FieldInputProps["classNames"] }): React.ReactElement {
  const { Button, Input } = useInputParts()
  const [showPicker, setShowPicker] = useState(false)
  const [date, setDate] = useState("")

  if (!showPicker) {
    return <Button type="button" variant="secondary" size="xs" className={classNames?.button} onClick={() => { setShowPicker(true) }}>Schedule...</Button>
  }

  return (
    <div className="mt-2 flex flex-col items-stretch gap-2 sm:flex-row sm:items-center">
      <Input type="datetime-local" aria-label="Publish at" className={classNames?.control} value={date} onChange={(e) => { setDate(e.target.value) }} min={new Date().toISOString().slice(0, 16)} />
      <Button type="button" size="xs" variant="primary" className={classNames?.button} onClick={() => { if (date) onSchedule(new Date(date).toISOString()) }} disabled={!date}>
        Confirm
      </Button>
    </div>
  )
}
