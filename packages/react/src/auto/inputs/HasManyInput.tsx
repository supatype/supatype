import React, { useEffect, useState } from "react"
import type { AnyDatabase } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import { type FieldInputProps } from "./contract.js"
import { FieldError } from "./field-parts.js"
import { RelationInput } from "./RelationInput.js"
import { findModel, foreignKeyColumn, isHasMany, useModels } from "./hooks/use-models.js"
import { readRows } from "./lib/read-rows.js"
import type { InputFieldConfig } from "./contract.js"
import type { RelationClient } from "./lib/relation-data.js"

/** Where a has-many field's rows live: the other model, and its column that points back. */
interface HasManySource {
  target: ModelDetails
  foreignKey: string
  ownerKey: string
}

/**
 * The model a has-many field reads and the belongs-to column on it that points back at the owner.
 * Undefined when the details do not settle it: no owner, or more than one column could be the one.
 */
export function hasManySource(models: readonly ModelDetails[], config: InputFieldConfig): HasManySource | undefined {
  const target = findModel(models, config.options?.target)
  const owners = models.filter((m) => m.fields.some((f) => f.name === config.name && isHasMany(f) && findModel(models, f.options?.target) === target))
  const owner = owners.length === 1 ? owners[0] : undefined
  if (target === undefined || owner === undefined) return undefined
  const back = target.fields.filter((f) => foreignKeyColumn(f) !== undefined && findModel(models, f.options?.target) === owner)
  const foreignKey = back.length === 1 && back[0] !== undefined ? foreignKeyColumn(back[0]) : undefined
  const ownerKey = owner.primaryKey[0]
  return foreignKey === undefined || ownerKey === undefined ? undefined : { target, foreignKey, ownerKey }
}

/** The rows a has-many field lists: `table`'s rows whose `foreignKey` is `ownerId`, by their `key`. */
interface RelatedRows {
  table: string
  key: string
  foreignKey: string
  ownerId: string
}

/** The keys of the related rows, or why they could not be read. */
async function relatedIds(client: RelationClient, { table, key, foreignKey, ownerId }: RelatedRows): Promise<{ ids: string[]; error: string | null }> {
  const { rows, error } = await readRows(client.from(table).select(key).eq(foreignKey, ownerId))
  return { ids: rows.map((row) => String(row[key])), error }
}

/**
 * A has-many field: the rows on the other side whose foreign key names this record, read from that
 * table because the record itself holds no column for them. Read only, since each row's link is
 * written on that row; an unsaved record has none yet. Read as the signed-in person, so rows their
 * rules hide are not listed, and a refusal is said.
 */
export function HasManyInput(props: FieldInputProps): React.ReactElement {
  const client = useSupatype<AnyDatabase>()
  const source = hasManySource(useModels(), props.config)
  const ownerValue = source === undefined ? undefined : props.record?.[source.ownerKey]
  const ownerId = ownerValue === undefined || ownerValue === null ? null : String(ownerValue)
  const [found, setFound] = useState<{ ids: string[]; error: string | null }>({ ids: [], error: null })

  // Primitives, not `source`: it is derived afresh from the details on every render.
  const table = source?.target.tableName
  const key = source?.target.primaryKey[0]
  const foreignKey = source?.foreignKey

  useEffect(() => {
    if (table === undefined || key === undefined || foreignKey === undefined || ownerId === null) return
    let cancelled = false
    void relatedIds(client, { table, key, foreignKey, ownerId }).then((read) => { if (!cancelled) setFound(read) })
    return () => { cancelled = true }
  }, [client, table, key, foreignKey, ownerId])

  return (
    <>
      <RelationInput {...props} value={found.ids} readOnly />
      {found.error !== null && <FieldError className={props.classNames?.error}>{found.error}</FieldError>}
    </>
  )
}
