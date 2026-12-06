import { writable, type Readable } from "svelte/store"
import type { AugmentedDatabase, AnyClient, AnyDatabase, SupatypeError } from "@supatype/client"
import { getSupatypeClient } from "./context.js"
import { reportThrown, runMutation, type MutationOperation, type MutationRequest } from "@supatype/client/bindings"

export type { MutationOperation }

/**
 * `filter`: equality filters for an update or delete. `select`: return the written rows, `true` for
 * every column or the columns as `.select()` takes them; without it `data` is null.
 */
export type MutationOptions = Pick<MutationRequest, "filter" | "select" | "onConflict">

export interface MutationStore<TRow> {
  mutate: (
    data?: Record<string, unknown> | Record<string, unknown>[] | undefined,
    options?: MutationOptions | undefined,
  ) => Promise<{ data: TRow[] | null; error: SupatypeError | null }>
  loading: Readable<boolean>
  error: Readable<SupatypeError | null>
}

export function createMutation<
  TDatabase extends AnyDatabase = AugmentedDatabase,
  TTable extends keyof TDatabase["public"]["Tables"] & string = keyof TDatabase["public"]["Tables"] & string,
  TRow = TDatabase["public"]["Tables"][TTable]["Row"],
>(
  table: TTable,
  operation: MutationOperation,
): MutationStore<TRow> {
  const client = getSupatypeClient<TDatabase>()
  const loading = writable(false)
  const error = writable<SupatypeError | null>(null)

  const mutate = async (
    data?: Record<string, unknown> | Record<string, unknown>[] | undefined,
    options?: MutationOptions | undefined,
  ) => {
    loading.set(true)
    error.set(null)

    try {
      const outcome = await runMutation<TRow>(client as AnyClient, table, operation, data, options)
      const result = { data: outcome.data, error: outcome.error }

      if (result.error) error.set(result.error)
      return result
    } catch (e) {
      const thrown = reportThrown(`createMutation("${table}", "${operation}")`, e)
      error.set(thrown)
      return { data: null, error: thrown }
    } finally {
      loading.set(false)
    }
  }

  return {
    mutate,
    loading: { subscribe: loading.subscribe },
    error: { subscribe: error.subscribe },
  }
}
