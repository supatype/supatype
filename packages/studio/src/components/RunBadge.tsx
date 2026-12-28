import React from "react"
import type { RunOutcome, RunRecord, RunStatus } from "../lib/schedules-admin.js"
import { Badge, type BadgeVariant } from "./ui.js"

export const OUTCOME_VARIANT: Record<RunOutcome, BadgeVariant> = {
  ok: "green",
  rejected: "red",
  error: "red",
  unavailable: "yellow",
  skipped: "outline",
}

const STATUS_VARIANT: Record<RunStatus, BadgeVariant> = {
  ...OUTCOME_VARIANT,
  running: "blue",
}

/** A stored run's status, with the HTTP status the function answered when there was one. */
export function RunBadge({ run }: { run: RunRecord }): React.ReactElement {
  const code = run.httpStatus === undefined ? "" : ` ${run.httpStatus}`
  return <Badge variant={STATUS_VARIANT[run.status]}>{`${run.status}${code}`}</Badge>
}
