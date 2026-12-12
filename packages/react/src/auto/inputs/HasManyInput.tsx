import React, { useEffect, useMemo, useState } from "react"
import type { AnyDatabase } from "@supatype/client"
import type { ModelDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import { useChildRelation } from "../form/child-form-context.js"
import { ChildRowsInput } from "./ChildRowsInput.js"
import { type FieldInputProps } from "./contract.js"
import { FieldError } from "../field-error.js"
import { FieldHint } from "./field-parts.js"
import { RelationInput } from "./RelationInput.js"
import { findModel, foreignKeyColumn, isHasMany, useModels } from "./hooks/use-models.js"
import { readRows } from "../lib/read-rows.js"
import type { InputFieldConfig } from "./contract.js"
import { rowToOption, shownColumns, type RecordSource, type RelationClient, type RelationDisplay } from "../lib/relation-data.js"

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

/** The most rows a has-many field lists. */
export const HAS_MANY_LIMIT = 100

/** The rows a has-many field lists: `table`'s rows whose `foreignKey` is `ownerId`, read with the columns a label needs. */
interface RelatedRows {
  source: RecordSource
  foreignKey: string
  ownerId: string
}

/** What a has-many field found: the keys, how each reads, and why a read failed. */
interface Found {
  ids: string[]
  displays: Record<string, RelationDisplay>
  error: string | null
}

const NOTHING_FOUND: Found = { ids: [], displays: {}, error: null }

/** The related rows in one request, so naming them costs no second one. */
async function relatedRows(client: RelationClient, { source, foreignKey, ownerId }: RelatedRows): Promise<Found> {
  const { rows, error } = await readRows(client.from(source.table).select(source.columns?.join(",") ?? "*").eq(foreignKey, ownerId).limit(HAS_MANY_LIMIT))
  const options = rows.map((row) => rowToOption(row, source))
  return { ids: options.map((o) => o.id), displays: Object.fromEntries(options.map((o) => [o.id, { label: o.label, initials: o.initials }])), error }
}

/**
 * A has-many field. When the form's model lists it in `children` it is editable rows (see
 * `ChildRowsInput`); otherwise it is the read only list of `ReadOnlyHasMany`.
 */
export function HasManyInput(props: FieldInputProps): React.ReactElement {
  const editing = useChildRelation(props.config.name)
  return editing === undefined ? <ReadOnlyHasMany {...props} /> : <ChildRowsInput {...props} editing={editing} />
}

/**
 * A has-many field the form does not write: the rows on the other side whose foreign key names this
 * record, read from that table because the record itself holds no column for them. Read only, since
 * each row's link is written on that row; an unsaved record has none yet. Read as the signed-in
 * person, so rows their rules hide are not listed, and a refusal is said. At most a hundred are listed.
 */
function ReadOnlyHasMany(props: FieldInputProps): React.ReactElement {
  const client = useSupatype<AnyDatabase>()
  const models = useModels()
  const source = useMemo(() => hasManySource(models, props.config), [models, props.config])
  const ownerValue = source === undefined ? undefined : props.record?.[source.ownerKey]
  const ownerId = ownerValue === undefined || ownerValue === null ? null : String(ownerValue)
  const [found, setFound] = useState<Found | null>(null)

  // Primitives, not `source`: it is derived afresh from the details whenever they change.
  const table = source?.target.tableName
  const key = source?.target.primaryKey[0]
  const foreignKey = source?.foreignKey
  const displayField = props.config.options?.displayField ?? "name"
  const columns = source === undefined ? undefined : shownColumns(source.target, displayField, key ?? "id")
  const columnList = columns?.join(",")

  useEffect(() => {
    if (table === undefined || key === undefined || foreignKey === undefined || ownerId === null || columnList === undefined) return
    let cancelled = false
    const read: RecordSource = { table, displayField, idKey: key, orderKey: key, columns: columnList.split(",") }
    void relatedRows(client, { source: read, foreignKey, ownerId }).then((rows) => { if (!cancelled) setFound(rows) })
    return () => { cancelled = true }
  }, [client, table, key, foreignKey, ownerId, displayField, columnList])

  const waiting = ownerId !== null && found === null
  const shown = found ?? NOTHING_FOUND
  return (
    <>
      {!waiting && <RelationInput key={ownerId ?? ""} {...props} value={shown.ids} seed={shown.displays} readOnly />}
      {shown.ids.length >= HAS_MANY_LIMIT && <FieldHint className={props.classNames?.hint}>{`Showing the first ${HAS_MANY_LIMIT}`}</FieldHint>}
      {shown.error !== null && <FieldError className={props.classNames?.error}>{shown.error}</FieldError>}
    </>
  )
}
