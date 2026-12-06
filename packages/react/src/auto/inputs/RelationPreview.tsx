import React, { useEffect, useState } from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import { useInputParts } from "./parts.js"
import { cn, tk } from "./style.js"
import { FieldInput } from "./FieldInput.js"
import { findModel, foreignKeyColumn, useModels } from "./hooks/use-models.js"
import { readRecord } from "./lib/relation-data.js"
import { IconX } from "./icons.js"
import type { AnyDatabase } from "@supatype/client"

/** The record, loaded by its key: `null` until it arrives or when there is none, with why when it could not be read. */
function useRelatedRecord(table: string, key: { column: string; value: string }): { record: Record<string, unknown> | null; loading: boolean; error: string | null } {
  const client = useSupatype<AnyDatabase>()
  const [state, setState] = useState<{ record: Record<string, unknown> | null; loading: boolean; error: string | null }>({ record: null, loading: true, error: null })
  useEffect(() => {
    let current = true
    setState({ record: null, loading: true, error: null })
    void readRecord(client, table, key).then((read) => { if (current) setState({ ...read, loading: false }) })
    return () => { current = false }
  }, [client, table, key.column, key.value])
  return state
}

/** Every field of the model with the record's value, read only. A relation is read from its foreign key column. */
function RecordFields({ model, record }: { model: ModelDetails; record: Record<string, unknown> }): React.ReactElement {
  return (
    <div className="flex flex-col">
      {model.fields.filter((f) => f.widget !== "blocks").map((f) => (
        <FieldInput key={f.name} config={f} value={record[foreignKeyColumn(f) ?? f.name]} onChange={() => {}} readOnly />
      ))}
    </div>
  )
}

function RelatedRecord({ target, recordId }: { target: string; recordId: string }): React.ReactElement {
  const { CodeBlock } = useInputParts()
  const model = findModel(useModels(), target)
  const table = model?.tableName ?? target
  const { record, loading, error } = useRelatedRecord(table, { column: model?.primaryKey[0] ?? "id", value: recordId })
  const note = cn("py-1 text-[0.8rem]", tk.textMutedForeground)

  if (loading) return <div className={note}>Loading…</div>
  if (error !== null) return <div role="alert" className={cn("text-[0.8rem]", tk.textDestructiveText)}>{error}</div>
  if (record === null) return <div className={note}>Record not found</div>
  if (model !== undefined) return <RecordFields model={model} record={record} />
  return <CodeBlock className={cn("whitespace-pre-wrap border-0 bg-transparent p-0 text-[0.72rem] leading-normal", tk.textMutedForeground)}>{JSON.stringify(record, null, 2)}</CodeBlock>
}

/** A linked record, read and shown over the page in a panel of its own, which closes on Escape. */
export function RelationPreview({ title, target, recordId, onClose }: { title: string; target: string; recordId: string; onClose: () => void }): React.ReactElement {
  const { IconButton, Modal } = useInputParts()
  return (
    <Modal label={title} onClose={onClose}>
      <div className={cn("flex shrink-0 items-center justify-between gap-3 border-b px-4 py-3", tk.borderBorder)}>
        <span className="min-w-0 truncate text-sm font-medium">{title}</span>
        <IconButton label="Close" onClick={onClose}><IconX /></IconButton>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <RelatedRecord target={target} recordId={recordId} />
      </div>
    </Modal>
  )
}
