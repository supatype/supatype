/**
 * What the kinds a schema declares beside its models (topics, queues) look like in Studio: how to
 * declare the first one, the states of a page's read, and their list in the schema view.
 */

import React from "react"
import type { ApiQueryResult } from "../hooks/useApiQuery.js"
import { EmptyState } from "./EmptyState.js"
import { ErrorBanner } from "./ErrorBanner.js"
import { Badge, Card, CodeBlock, LoadingRows, TextLink } from "./ui.js"

/** The page a project with none of a kind gets: what it is, and how to declare one. */
export function DeclareFirst({ title, description, snippet }: {
  title: string
  description: string
  snippet: string
}): React.ReactElement {
  return (
    <div className="space-y-3">
      <EmptyState title={title} description={description} />
      <CodeBlock>{snippet}</CodeBlock>
    </div>
  )
}

/** One page's read, and how to tell that the project has nothing of the kind. */
export interface DeclaredRead<T> {
  query: ApiQueryResult<T>
  /** The failure says the database has no such thing, which is an empty project and not an error. */
  absent: boolean
  empty: (data: T) => boolean
  placeholder: React.ReactElement
}

/** Loading, failure and the empty project; `children` gets the data once there is some. */
export function DeclaredBoundary<T>({ read, children }: {
  read: DeclaredRead<T>
  children: (data: T) => React.ReactNode
}): React.ReactElement {
  const { data, loading, error, refetch } = read.query
  if (read.absent) return read.placeholder
  if (error !== null) return <ErrorBanner message={error} onRetry={refetch} />
  if (loading && data === null) return <LoadingRows />
  if (data === null || read.empty(data)) return read.placeholder
  return <>{children(data)}</>
}

/** Whether all of a kind is well, in the words of the badge beside its title. */
export interface DeclaredStatus {
  title: string
  failing: boolean
  words: string
}

/** A kind's Dashboard card: its title, how it is doing, and a line per one worth naming. */
export function DeclaredStatusCard({ status, children }: { status: DeclaredStatus; children: React.ReactNode }): React.ReactElement {
  return (
    <Card className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="text-sm font-medium">{status.title}</div>
        <Badge variant={status.failing ? "red" : "green"}>{status.words}</Badge>
      </div>
      {children}
    </Card>
  )
}

export interface DeclaredRow {
  key: string
  name: string
  href: string
  summary: string
}

/** The declared ones of a kind, each with a link and how it is set up. */
export function DeclaredListCard({ title, rows }: { title: string; rows: readonly DeclaredRow[] }): React.ReactElement {
  return (
    <Card className="mb-3 flex-shrink-0">
      <div className="px-4 py-2 border-b border-border text-sm font-medium">{title}</div>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {rows.map((row) => (
          <li key={row.key} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2 text-sm">
            <TextLink to={row.href} className="font-medium">{row.name}</TextLink>
            <span className="text-xs text-muted-foreground">{row.summary}</span>
          </li>
        ))}
      </ul>
    </Card>
  )
}
