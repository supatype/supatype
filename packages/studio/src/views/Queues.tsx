import React from "react"
import { QueuesDeadLetters } from "./queues/DeadLetters.js"
import { QueuesMessages } from "./queues/Messages.js"
import { QueuesOverview } from "./queues/Overview.js"

export type QueuesPage = "overview" | "messages" | "dead-letters"

const PAGES: Record<QueuesPage, () => React.ReactElement> = {
  overview: QueuesOverview,
  messages: QueuesMessages,
  "dead-letters": QueuesDeadLetters,
}

/** The Queues section: the page the route names, over `queues.config`, the queue tables and pg_topics. */
export function Queues({ page }: { page: QueuesPage }): React.ReactElement {
  const Page = PAGES[page]
  return <Page />
}
