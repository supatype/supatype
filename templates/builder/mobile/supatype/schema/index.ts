import type {
  CreatedBy,
  DateOnly,
  Default,
  Model,
  Optional,
  Owner,
  UUID,
  WithTimestamps,
} from "@supatype/types"

/**
 * One row per task, private to the person who made it. `created_by` is filled by the database
 * from the signed-in user, so no client can write a task into somebody else's list.
 */
export type Task = Model<WithTimestamps<{
  id: UUID
  title: string
  notes: Optional<string>
  priority: Default<"low" | "normal" | "high", "normal">
  done: Default<boolean, false>
  due_on: Optional<DateOnly>
  created_by: CreatedBy<{ onDelete: "cascade" }>
}>, {
  access: {
    read: Owner<"created_by">
    create: Owner<"created_by">
    update: Owner<"created_by">
    delete: Owner<"created_by">
  }
}>
