import type { QueryBuilder, SupatypeClient } from "@supatype/client"
import type { ModelConfig } from "../config.js"
import { listOrder, withOrder, type ListOrder } from "./list-order.js"
import { anyFieldContains } from "./postgrest-search.js"
import { keyFields } from "./record-key.js"

/** What a read of a model's records asks for. */
export interface RecordsRead {
  /** The columns to return, joined for `select`; every column when absent. */
  columns?: string | undefined
  /** Text to find in any of `searchable`; no filter when empty. */
  search: string
  /** The columns a search matches, from `useSearchColumns`. */
  searchable: readonly string[]
  /** The order the reader chose; the model's default when absent. */
  sort?: ListOrder | null | undefined
}

/**
 * A model's records as its list reads them: searched on the server across every search field, and
 * never unordered. The chosen or default column comes first, then the key, so a page reads the same
 * twice. The caller adds the range.
 */
export function modelRecordsQuery(client: SupatypeClient, model: ModelConfig, read: RecordsRead): QueryBuilder<Record<string, unknown>> {
  let query = client.from(model.tableName).select(read.columns)
  if (read.search !== "" && read.searchable.length > 0) query = query.or(anyFieldContains(read.searchable, read.search))
  return withOrder(query, listOrder(read.sort ? [read.sort] : [], model.defaultSort, keyFields(model)))
}
