/**
 * The project's timed jobs: what runs, when it runs next, how it last went, and the stored run
 * history per job. "Run now" makes the same call the timer makes, and the page shows the answer it
 * gets back.
 */

import React, { useCallback, useMemo, useState } from "react"
import { useStudioClient } from "../StudioCore.js"
import { EmptyState } from "../components/EmptyState.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { Badge, Button, LoadingRows, Notice, PageHeader, TableCard, Td, Th, tableRowClass, type BadgeVariant } from "../components/ui.js"
import { useApiQuery } from "../hooks/useApiQuery.js"
import { useInterval } from "../hooks/useTabActivity.js"
import { describeSchedule, formatDuration, formatUtc } from "../lib/schedule-words.js"
import {
  fetchJobs,
  fetchRuns,
  runJobNow,
  type JobEntry,
  type JobListing,
  type LastRun,
  type RunOutcome,
  type RunRecord,
  type RunStatus,
} from "../lib/schedules-admin.js"

/** How often the list is read again, so a run the timer made shows without a click. */
const REFRESH_MS = 30_000

const OUTCOME_VARIANT: Record<RunOutcome, BadgeVariant> = {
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

/** The last run's outcome, when it ran and how long it took, and the reason when there is one. */
function LastRunCell({ last }: { last: LastRun | null }): React.ReactElement {
  if (last === null) {
    return <Td className="text-xs text-muted-foreground">No runs yet</Td>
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

/** How Run now and History behave for every row: which job is waiting, what is selected, and the calls. */
interface RowControl {
  running: string | null
  off: boolean
  selected: string | null
  onRun: (name: string) => void
  onHistory: (name: string) => void
}

const JobRow = React.memo(function JobRow({ job, control }: { job: JobEntry; control: RowControl }): React.ReactElement {
  const { running, off, selected, onRun, onHistory } = control
  const busy = running === job.name
  return (
    <tr className={tableRowClass(true)}>
      <Td className="font-medium font-mono">{job.name}</Td>
      <Td className="font-mono text-xs">{job.function}</Td>
      <Td>{describeSchedule(job)}</Td>
      <Td className="text-xs text-muted-foreground">{job.next === null ? "not scheduled" : formatUtc(job.next)}</Td>
      <LastRunCell last={job.last} />
      <Td>
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant={selected === job.name ? "primary" : "secondary"} onClick={() => onHistory(job.name)}>
            {selected === job.name ? "Hide history" : "History"}
          </Button>
          <Button size="xs" disabled={off || running !== null} onClick={() => onRun(job.name)}>
            {busy ? "Running..." : "Run now"}
          </Button>
        </div>
      </Td>
    </tr>
  )
})

/** What a reader needs to know about why nothing runs. */
function ListingNotice({ listing }: { listing: JobListing }): React.ReactElement | null {
  if (listing.off !== undefined) {
    return <Notice>Timed jobs are off on this server: {listing.off}.</Notice>
  }
  return null
}

const RUN_STATUSES_VARIANT = STATUS_VARIANT

function HistoryRow({ run }: { run: RunRecord }): React.ReactElement {
  const code = run.httpStatus === undefined ? "" : ` ${run.httpStatus}`
  return (
    <tr className={tableRowClass(false)}>
      <Td className="text-xs text-muted-foreground">{formatUtc(run.startedAt)}</Td>
      <Td className="text-xs text-muted-foreground">{run.finishedAt === null ? "still running" : formatUtc(run.finishedAt)}</Td>
      <Td className="text-xs">{formatDuration(run.durationMs)}</Td>
      <Td>
        <Badge variant={RUN_STATUSES_VARIANT[run.status]}>{`${run.status}${code}`}</Badge>
      </Td>
      <Td className="text-xs text-muted-foreground">{run.trigger === "manual" ? "run now" : "timer"}</Td>
      <Td className="text-xs text-muted-foreground">{run.error ?? ""}</Td>
    </tr>
  )
}

/** Stored run history for the job selected in the list. */
function JobHistory({ jobName, onClose }: { jobName: string; onClose: () => void }): React.ReactElement {
  const client = useStudioClient()
  const { data, error, refetch } = useApiQuery<RunRecord[]>(() => fetchRuns(client, jobName), [client, jobName])
  if (error !== null && data === null) return <ErrorBanner message={error} onRetry={refetch} />
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">Run history for <span className="font-mono">{jobName}</span></h2>
        <div className="flex items-center gap-1.5">
          <Button size="xs" onClick={refetch}>Refresh history</Button>
          <Button size="xs" variant="ghost" onClick={onClose}>Close</Button>
        </div>
      </div>
      {data === null ? (
        <LoadingRows count={2} />
      ) : data.length === 0 ? (
        <EmptyState title="No runs yet" description="Runs appear here after the timer or Run now starts this job." />
      ) : (
        <TableCard head={<><Th>Started</Th><Th>Finished</Th><Th>Duration</Th><Th>Status</Th><Th>Trigger</Th><Th>Error</Th></>}>
          {data.map((run) => <HistoryRow key={run.id} run={run} />)}
        </TableCard>
      )}
    </div>
  )
}

/** Everything the page shows once the list has loaded. */
function JobsView({ listing, control, onRefresh }: {
  listing: JobListing
  control: RowControl
  onRefresh: () => void
}): React.ReactElement {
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
      <PageHeader title="Scheduled jobs" action={<Button size="xs" onClick={onRefresh}>Refresh</Button>} />
      <ListingNotice listing={listing} />
      <TableCard head={<><Th>Job</Th><Th>Function</Th><Th>Schedule</Th><Th>Next run</Th><Th>Last result</Th><Th /></>}>
        {listing.jobs.map((job) => <JobRow key={job.name} job={job} control={control} />)}
      </TableCard>
    </div>
  )
}

export function ScheduledJobs(): React.ReactElement {
  const client = useStudioClient()
  const { data, error, refetch } = useApiQuery<JobListing>(() => fetchJobs(client), [client])
  const [running, setRunning] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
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

  const onHistory = useCallback((name: string) => {
    setSelected((current) => (current === name ? null : name))
  }, [])

  const control = useMemo<RowControl>(
    () => ({ running, off: data?.off !== undefined, selected, onRun, onHistory }),
    [running, data?.off, selected, onRun, onHistory],
  )

  if (error !== null && data === null) return <ErrorBanner message={error} onRetry={refetch} />
  if (data === null) return <LoadingRows />
  return (
    <div className="flex flex-col gap-4">
      {runError !== null && <ErrorBanner message={runError} />}
      <JobsView listing={data} control={control} onRefresh={refetch} />
      {selected !== null && <JobHistory jobName={selected} onClose={() => setSelected(null)} />}
    </div>
  )
}
