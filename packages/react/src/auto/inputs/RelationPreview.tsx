import React, { useEffect, useState } from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import { useSupatype } from "../../context.js"
import { useAutoParts } from "../parts.js"
import { cn } from "../style.js"
import { findModel, foreignKeyColumn, useModels } from "./hooks/use-models.js"
import { previewText } from "../lib/preview-text.js"
import { readRecord } from "../lib/relation-data.js"
import { IconX } from "./icons.js"
import { FieldError } from "./field-parts.js"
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

/** Every field of the model with the record's value as plain text. A relation is read from its foreign key column. */
function RecordFields({ model, record }: { model: ModelDetails; record: Record<string, unknown> }): React.ReactElement {
  const { Text } = useAutoParts()
  return (
    <div className="flex flex-col gap-3">
      {model.fields.filter((f) => f.widget !== "blocks").map((f) => (
        <div key={f.name}>
          <Text as="div" tone="muted" className="text-[0.72rem]">{f.label}</Text>
          <Text as="div" className="whitespace-pre-wrap break-words text-sm">{previewText(f, record[foreignKeyColumn(f) ?? f.name]) || "-"}</Text>
        </div>
      ))}
    </div>
  )
}

function RelatedRecord({ target, recordId }: { target: string; recordId: string }): React.ReactElement {
  const { CodeBlock, Text } = useAutoParts()
  const model = findModel(useModels(), target)
  const table = model?.tableName ?? target
  const { record, loading, error } = useRelatedRecord(table, { column: model?.primaryKey[0] ?? "id", value: recordId })
  if (loading) return <Text as="div" tone="muted" className="py-1 text-[0.8rem]">Loading…</Text>
  if (error !== null) return <FieldError as="div" className="text-[0.8rem]">{error}</FieldError>
  if (record === null) return <Text as="div" tone="muted" className="py-1 text-[0.8rem]">Record not found</Text>
  if (model !== undefined) return <RecordFields model={model} record={record} />
  return <CodeBlock className="whitespace-pre-wrap border-0 bg-transparent p-0 text-[0.72rem] leading-normal">{JSON.stringify(record, null, 2)}</CodeBlock>
}

/** A linked record, read and shown over the page in a panel of its own, which closes on Escape. */
export function RelationPreview({ title, target, recordId, onClose }: { title: string; target: string; recordId: string; onClose: () => void }): React.ReactElement {
  const { IconButton, Modal, Surface } = useAutoParts()
  return (
    <Modal label={title} onClose={onClose}>
      <Surface edge="bottom" className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
        <span className="min-w-0 truncate text-sm font-medium">{title}</span>
        <IconButton label="Close" onClick={onClose}><IconX /></IconButton>
      </Surface>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <RelatedRecord target={target} recordId={recordId} />
      </div>
    </Modal>
  )
}
