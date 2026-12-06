import React from "react"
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
        </div>
      )}
    </Root>
  )
}
