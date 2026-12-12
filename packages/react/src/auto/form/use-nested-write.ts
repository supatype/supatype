import { useCallback } from "react"
import { defaultQueryCache, type AnyClient, type AnyDatabase, type SupatypeError } from "@supatype/client"
import { reportThrown } from "@supatype/client/bindings"
import { useSupatype } from "../../context.js"
import { tableWritten } from "../../table-writes.js"
import type { NestedCall, WriteNested } from "./save-record.js"

/** A nested write that never got an answer, as the error a result carries. */
function failed(table: string, thrown: unknown): { data: null; error: SupatypeError } {
  return { data: null, error: reportThrown(`useRecordForm("${table}") nested write`, thrown) }
}

/**
 * The write of one parent row and its child rows in one request, through `supatype.nested`. As a
 * write through `useMutation` does, it tells every read of the table, and of each child table the
 * call wrote, that the rows changed. Never throws.
 */
export function useNestedWrite(table: string, childTables: readonly string[]): WriteNested {
  const client = useSupatype<AnyDatabase>()
  const tables = childTables.join(",")
  return useCallback(async (call: NestedCall) => {
    try {
      const nested = client.nested(table)
      const version = call.version === undefined ? {} : { version: call.version }
      const outcome = call.mode === "create"
        ? await nested.create({ record: call.record, children: call.children, ...version })
        : await nested.update(call.key ?? {}, { record: call.record, children: call.children, ...version })
      if (outcome.error === null) markWritten(client, table, tables)
      return outcome
    } catch (thrown) {
      return failed(table, thrown)
    }
  }, [client, table, tables])
}

function markWritten(client: AnyClient, table: string, childTables: string): void {
  defaultQueryCache.clear()
  for (const written of [table, ...childTables.split(",").filter((name) => name !== "")]) tableWritten(client, written)
}
