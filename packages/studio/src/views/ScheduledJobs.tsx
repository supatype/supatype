/**
 * The project's timed jobs: what runs, when it runs next, and how it last went.
 *
 * Built on the same primitives as the other list views (`TableCard`, `Badge`, `Button`). The server
 * keeps the last result in memory on the replica that leads, so it is the result since the server
 * started and not a history; stored history comes later. "Run now" makes the same call the timer
 * makes, and the page shows the answer it gets back.
 */

import React, { useCallback, useState } from "react"
import { useStudioClient } from "../StudioCore.js"
import { EmptyState } from "../components/EmptyState.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { Badge, Button, Card, TableCard, Td, Th, type BadgeVariant } from "../components/ui.js"
import { useApiQuery } from "../hooks/useApiQuery.js"
import { useInterval } from "../hooks/useTabActivity.js"
import { describeSchedule, formatDuration, formatUtc } from "../lib/schedule-words.js"
import { fetchJobs, runJobNow, type JobEntry, type JobListing, type LastRun, type RunOutcome } from "../lib/schedules-admin.js"

/** How often the list is read again, so a run the timer made shows without a click. */
const REFRESH_MS = 30_000

const OUTCOME_VARIANT: Record<RunOutcome, BadgeVariant> = {
  ok: "green",
  rejected: "red",
  error: "red",
  unavailable: "yellow",
  skipped: "outline",
}

/** The last run's outcome, when it ran and how long it took, and the reason when there is one. */
function LastRunCell({ last }: { last: LastRun | null }): React.ReactElement {
  if (last === null) {
    return <Td className="text-xs text-muted-foreground">No run since the server started</Td>
  }
  const status = last.status === undefined ? "" : ` ${last.status}`
  return (
    <Td>
      <Badge variant={OUTCOME_VARIANT[last.outcome]}>{`${last.outcome}${status}`}</Badge>
      <span className="ml-2 text-xs text-muted-foreground">
        {formatUtc(last.at)}, {formatDuration(last.durationMs)}, {last.trigger === "manual" ? "run now" : "timer"}
      </span>
      {last.reason !== undefined && <div className="text-xs text-muted-foreground">{last.reason}</div>}
    </Td>
  )
}

interface JobRowProps {
  job: JobEntry
  /** The job whose Run now is waiting for its answer, or null. */
  running: string | null
  onRun: (name: string) => void
  /** True when no job can run on this server, so Run now is refused. */
  off: boolean
}

function JobRow({ job, running, onRun, off }: JobRowProps): React.ReactElement {
  const busy = running === job.name
  return (
    <tr className="border-b border-border hover:bg-accent/50">
      <Td className="font-medium font-mono">{job.name}</Td>
      <Td className="font-mono text-xs">{job.function}</Td>
      <Td>{describeSchedule(job)}</Td>
      <Td className="text-xs text-muted-foreground">{job.next === null ? "not scheduled" : formatUtc(job.next)}</Td>
      <LastRunCell last={job.last} />
      <Td>
        <Button size="xs" disabled={off || running !== null} onClick={() => onRun(job.name)}>
          {busy ? "Running..." : "Run now"}
        </Button>
      </Td>
    </tr>
  )
}

/** What a reader needs to know about whose results these are, or why nothing runs. */
function ListingNotice({ listing }: { listing: JobListing }): React.ReactElement | null {
  if (listing.off !== undefined) {
    return <Card className="px-4 py-3 text-xs text-muted-foreground">Timed jobs are off on this server: {listing.off}.</Card>
  }
  if (!listing.leader) {
    return (
      <Card className="px-4 py-3 text-xs text-muted-foreground">
        This server runs more than one copy, and the one that answered does not keep the clock. Results from the timer are
        held by the copy that does, so only runs started here are shown.
      </Card>
    )
  }
  return null
}

interface JobsViewProps {
  listing: JobListing
  running: string | null
  onRun: (name: string) => void
  onRefresh: () => void
}

/** Everything the page shows once the list has loaded. */
export function JobsView({ listing, running, onRun, onRefresh }: JobsViewProps): React.ReactElement {
  if (listing.jobs.length === 0) {
    return (
      <EmptyState
        title="No scheduled jobs"
        description="Declare a job under schedules in supatype.config.ts and run supatype push. Each one calls an edge function on its schedule."
        action={onRefresh}
        actionLabel="Refresh"
      />
    )
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">Scheduled jobs</h3>
        <Button size="xs" onClick={onRefresh}>Refresh</Button>
      </div>
      <ListingNotice listing={listing} />
      <TableCard head={<><Th>Job</Th><Th>Function</Th><Th>Schedule</Th><Th>Next run</Th><Th>Last result</Th><Th /></>}>
        {listing.jobs.map((job) => (
          <JobRow key={job.name} job={job} running={running} onRun={onRun} off={listing.off !== undefined} />
        ))}
      </TableCard>
    </div>
  )
}

export function ScheduledJobs(): React.ReactElement {
  const client = useStudioClient()
  const { data, loading, error, refetch } = useApiQuery<JobListing>(() => fetchJobs(client), [client])
  const [running, setRunning] = useState<string | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  useInterval(refetch, REFRESH_MS)

  const onRun = useCallback((name: string) => {
    setRunning(name)
    setRunError(null)
    runJobNow(client, name)
      .catch((err: unknown) => setRunError(err instanceof Error ? err.message : `Could not run ${name}`))
      .finally(() => {
        setRunning(null)
        refetch()
      })
  }, [client, refetch])

  if (error !== null && data === null) return <ErrorBanner message={error} onRetry={refetch} />
  if (data === null) return <div className="text-sm text-muted-foreground">Loading scheduled jobs...</div>
  return (
    <div className="flex flex-col gap-4">
      {runError !== null && <ErrorBanner message={runError} />}
      <JobsView listing={data} running={running} onRun={onRun} onRefresh={refetch} />
    </div>
  )
}
