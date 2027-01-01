/**
 * The model hook events, in one module with no imports, so the schema extractor and the hook
 * generators can share them without the extractor loading the generators' dependencies.
 */

/** Every event a model's `hooks` may declare. */
export const HOOK_EVENTS = ["beforeChange", "afterChange", "beforeDelete", "afterDelete"] as const

/** The after-hook events, the only ones `columns` applies to. */
export type AfterHookEvent = "afterChange" | "afterDelete"

/** How many rows one after-hook call carries when the hook sets no `rowsPerCall`. The server's default. */
export const DEFAULT_ROWS_PER_CALL = 100

/** The most rows one after-hook call may be set to carry. The server holds to the same number. */
export const MAX_ROWS_PER_CALL = 1000

/** Whether a hook event runs after the write, from the change log, rather than before it. */
export function isAfterHookEvent(event: string): event is AfterHookEvent {
  return event === "afterChange" || event === "afterDelete"
}
