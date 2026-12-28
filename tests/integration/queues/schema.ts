import type { Model, Private, Public, Queue, Role, UUID } from "@supatype/types"

/**
 * What the handler function was called with. The function writes it with the anon key, since a
 * function has the service role key only when the config grants it one; only the service role reads.
 */
export type HandlerCall = Model<{
  id: UUID
  scheduledBy: string
  request: string
}, {
  access: {
    read: Private
    create: Public
  }
}>

/** Worked by a `client.queues` consumer: acks, retries, dead letters and requeue. */
export type Jobs = Queue<"jobs", {
  message: {
    jobId: UUID
    note: string
    count: number
    urgent: boolean
    locale: "en" | "de"
    tags: string[]
  }
  visibility: "10 seconds"
  attempts: 3
  backoff: "3 seconds"
  access: {
    send: Role<"producer">
    receive: Role<"worker">
  }
}>

/** Delayed sends. */
export type Later = Queue<"later", {
  message: { jobId: UUID }
  access: {
    send: Role<"producer">
    receive: Role<"worker">
  }
}>

/** A consumer that is waiting when the message arrives. */
export type Nudged = Queue<"nudged", {
  message: { jobId: UUID }
  access: {
    send: Role<"producer">
    receive: Role<"worker">
  }
}>

/** Worked by the server, which calls the `queue-worker` edge function. */
export type Handled = Queue<"handled", {
  message: {
    caseId: UUID
    outcome: "ack" | "fail"
  }
  attempts: 2
  backoff: "2 seconds"
  access: {
    send: Role<"producer">
    receive: Role<"worker">
  }
  handler: { function: "queue-worker" }
}>
