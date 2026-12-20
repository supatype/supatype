/**
 * What `@supatype/server` shares with this client, so the two cannot drift apart.
 *
 * Not a public API: it changes with `@supatype/server`, which is released in step with this package.
 * An application imports `@supatype/client` or `@supatype/server`, never this.
 *
 * The server client keeps the browser client's contract by reusing its parts rather than copying
 * them: the same filter methods, the same reading of a JSON body that keeps exact-value columns
 * exact, the same writing of a body holding a `bigint`, and the same turning of a refusal into an
 * error. Both entry points load the same modules, so what the generated `client.ts` registers is what
 * the server client reads.
 */
export { FilterBuilder, type FilterOperator, type RowFilter } from "./filters.js"
export { conflictColumns, readRows, refusal } from "./query.js"
export { stringifyWithBigInts } from "./exact-values.js"
export { registeredDraftModel, type DraftModel } from "./draft-models-registry.js"
export { registeredHookedTable, type HookedTable, type HookEvent } from "./hooked-tables-registry.js"
export { isJsonObject } from "./json.js"
export { base64urlBytes, decodeJwtPayload } from "./jwt.js"
export {
  createCall,
  createdKeys,
  inCreatedOrder,
  keysOfRows,
  readBackColumns,
  recordKeysFilter,
  wireKey,
  type RecordKey,
} from "./draft-create.js"
export { DRAFT_SCHEMA, PUBLISHING_SCHEMA } from "./types.js"
