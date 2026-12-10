import React, { useEffect, useMemo, useState } from "react"
import type { SupatypeClient } from "@supatype/client"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useAdminConfig } from "../hooks/useAdminConfig.js"
import { isJsonObject } from "../lib/json.js"
import { keyedFrom, keySelect, recordIdOf, type KeyedModel } from "../lib/record-key.js"
import { modelKeyColumns } from "../lib/list-order.js"
import { hasManySource, isHasMany, type LinkPair } from "../lib/relation-link.js"
import { RelationWidget } from "./RelationWidget.js"
import type { WidgetProps } from "./FieldWidget.js"

export { isHasMany }

/** The rows a has-many field lists: `table`'s rows, named by `key`, whose `filters` are the owner's values. */
interface RelatedRows {
  table: string
  key: KeyedModel
  filters: ReadonlyArray<readonly [column: string, value: string]>
}

/** The ids of the related rows, or null when they could not be read. */
async function relatedIds(client: SupatypeClient, { table, key, filters }: RelatedRows): Promise<string[] | null> {
  try {
    const query = filters.reduce((q, [column, value]) => q.eq(column, value), client.from(table).select(keySelect(key)))
    const result = await query
    const rows: unknown = result.data
    if (result.error !== null || !Array.isArray(rows)) return null
    return rows.filter(isJsonObject).map((row) => recordIdOf(key, row))
  } catch {
    return null
  }
}

/** The owner's value for each pair of the back pointer, or null when the owner has none of them yet. */
function ownerFilters(links: readonly LinkPair[], record: Record<string, unknown> | undefined): RelatedRows["filters"] | null {
  const held = links.map(({ column, references }) => [column, record?.[references]] as const)
  if (held.some(([, value]) => value === undefined || value === null)) return null
  return held.map(([column, value]) => [column, String(value)] as const)
}

/**
 * A has-many field: the rows on the other side whose foreign key names this record, read from that
 * table because the record itself holds no column for them. Read only, since each row's link is
 * written on that row; an unsaved record has none yet.
 */
export function HasManyWidget(props: WidgetProps): React.ReactElement {
  const client = useAdminClient()
  const { models } = useAdminConfig()
  const source = useMemo(() => hasManySource(models, props.config), [models, props.config])
  const filters = source === undefined ? null : ownerFilters(source.links, props.record)
  const [ids, setIds] = useState<string[]>([])

  // The owner's values as text: the record is a new object whenever the form changes, but the read
  // is only worth repeating when the values that select the rows have.
  const filterText = filters === null ? null : JSON.stringify(filters)

  useEffect(() => {
    if (source === undefined || filters === null) return
    let cancelled = false
    const key = keyedFrom(modelKeyColumns(source.target))
    void relatedIds(client, { table: source.target.tableName, key, filters }).then((found) => {
      if (!cancelled && found !== null) setIds(found)
    })
    return () => {
      cancelled = true
    }
  }, [client, source, filterText])

  return <RelationWidget {...props} value={ids} readOnly />
}
