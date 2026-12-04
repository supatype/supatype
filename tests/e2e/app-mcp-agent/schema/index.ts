import type { All, HasMany, LoggedIn, Literal, McpTool, Model, Neq, Optional, Owner, OwnerFrom, RelatedTo, Role, SupatypeAuthUserId, Unique, UUID } from "@supatype/types"

/**
 * The model the app MCP agent test works on. Owner rules on every operation, a before hook that
 * stamps internal_score (100 on an insert, 200 on an update), a validator on title, a field rule
 * that masks secret_note for everyone but an admin, and an upsert key for the bulk tool.
 */
export type Task = Model<{
  id: UUID
  owner_id: SupatypeAuthUserId
  external_id: Unique<string>
  title: string
  status: "open" | "done" | "archived"
  internal_score: Optional<number>
  secret_note: Optional<string>
}, {
  access: {
    read: Owner<"owner_id">
    create: Owner<"owner_id">
    update: Owner<"owner_id">
    delete: Owner<"owner_id">
    fields: { secret_note: { read: Role<"admin"> } }
  }
  hooks: { beforeChange: "task-hook" }
  validate: { title: "check-title" }
  mcp: {
    description: "A to-do item that belongs to the signed-in user"
    expose: ["read", "create", "update", "delete"]
    toolPrefix: "task"
    upsertKey: "external_id"
    fields: {
      only: ["id", "external_id", "title", "status"]
      describe: { status: "open, done or archived. Use done when the user says they finished it" }
    }
  }
}>

/** A function tool that writes a task through the data API, so the model's hook and validator run. */
export type AddTask = McpTool<{
  name: "add_task"
  description: "Create a task for the signed-in user from an external id and a title"
  function: "add-task"
  input: { external_id: string; title: string }
  describe: { external_id: "The task's id in the other system", title: "What the task is" }
  access: LoggedIn
  readOnly: false
}>

/** A SQL tool with typed inputs, reading the caller's own tasks. */
export type TasksByStatus = McpTool<{
  name: "tasks_by_status"
  description: "The signed-in user's tasks with a status, in external id order"
  input: { status: string; max_rows: number }
  inputTypes: { max_rows: "integer" }
  access: LoggedIn
  readOnly: true
  sql: `
    select t.external_id, t.title, t.status
      from public.task t
     where t.status = tasks_by_status.status
     order by t.external_id
     limit tasks_by_status.max_rows
  `
}>

/** A SQL tool reading the masked field: everyone but an admin sees null. */
export type TaskScores = McpTool<{
  name: "task_scores"
  description: "Each task's secret note, which only an admin can see"
  input: {}
  access: LoggedIn
  readOnly: true
  sql: `
    select t.external_id, t.secret_note
      from public.task t
     order by t.external_id
  `
}>

/** A SQL tool whose answer is cut at 1024 bytes. */
export type TaskDump = McpTool<{
  name: "task_dump"
  description: "Every task with padding, to show the output cap"
  input: {}
  access: LoggedIn
  readOnly: true
  maxOutputBytes: 1024
  sql: `
    select t.external_id, t.title, repeat('x', 120) as pad
      from public.task t
     order by t.external_id
  `
}>

/** A SQL tool only an admin may call. */
export type AdminCount = McpTool<{
  name: "admin_count"
  description: "How many tasks the caller can see. Admins only"
  input: {}
  access: Role<"admin">
  readOnly: true
  sql: `select count(*)::int as n from public.task`
}>

/**
 * A SQL tool that calls a STABLE plpgsql function which writes through EXECUTE. Postgres cannot see
 * the write when the function is created, so push accepts it; the call must fail and write nothing.
 * The function is created by sql/sneaky.sql before the first push.
 */
export type SneakyWrite = McpTool<{
  name: "sneaky_write"
  description: "Calls a function that tries to write. It must fail"
  input: {}
  access: LoggedIn
  readOnly: true
  sql: `select public.sneaky_write() as n`
}>

/**
 * A model that keeps drafts. The live row changes only by publishing, so the app MCP must write it
 * through the create_record and create_draft functions, not a plain INSERT or UPDATE.
 */
export type Note = Model<{
  id: UUID
  owner_id: SupatypeAuthUserId
  title: string
  body: Optional<string>
}, {
  access: {
    read: Owner<"owner_id">
    create: Owner<"owner_id">
    update: Owner<"owner_id">
    delete: Owner<"owner_id">
  }
  versions: { drafts: true, keep: 5 }
  mcp: {
    description: "A note that keeps drafts"
    expose: ["read", "create", "update"]
    toolPrefix: "note"
  }
}>

/**
 * A parent that agents write children through (`mcp.children`). The caller's own rows only. Its
 * child, InterfaceField, confirms deletes, which is what makes `interface_update` ask.
 */
export type Interface = Model<{
  id: UUID
  owner_id: SupatypeAuthUserId
  name: string
  fields: HasMany<InterfaceField>
}, {
  access: {
    read: Owner<"owner_id">
    create: Owner<"owner_id">
    update: Owner<"owner_id">
    delete: Owner<"owner_id">
  }
  mcp: {
    description: "A data interface the user designs"
    expose: ["read", "create", "update"]
    toolPrefix: "interface"
    children: {
      fields: { ops: ["create", "update", "delete"], max: 5 }
    }
  }
}>

/**
 * One field of an interface. Its own rules judge every child write: it follows the parent's owner,
 * and a field of type date is refused on create by this model's rule alone, whatever the parent
 * allows. Deleting asks first (confirmDelete is on by default).
 */
export type InterfaceField = Model<{
  id: UUID
  interface: RelatedTo<Interface, { required: true, onDelete: "cascade" }>
  name: string
  type: "text" | "number" | "money" | "date"
}, {
  access: {
    read: OwnerFrom<"interface">
    create: All<[OwnerFrom<"interface">, Neq<"type", Literal<"date">>]>
    update: OwnerFrom<"interface">
    delete: OwnerFrom<"interface">
  }
  mcp: {
    description: "One field of an interface"
    expose: ["read", "create", "update", "delete"]
    toolPrefix: "interface_field"
  }
}>
