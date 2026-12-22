import React from "react"
import { TopicsEvents } from "./topics/Events.js"
import { TopicsGroups } from "./topics/Groups.js"
import { TopicsOverview } from "./topics/Overview.js"
import { TopicsSyncErrors } from "./topics/SyncErrors.js"

export type TopicsPage = "overview" | "events" | "groups" | "sync-errors"

const PAGES: Record<TopicsPage, () => React.ReactElement> = {
  overview: TopicsOverview,
  events: TopicsEvents,
  groups: TopicsGroups,
  "sync-errors": TopicsSyncErrors,
}

/** The Topics section: the page the route names, over the project's queue tables and pg_topics' views. */
export function Topics({ page }: { page: TopicsPage }): React.ReactElement {
  const Page = PAGES[page]
  return <Page />
}
