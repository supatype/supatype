import React, { useState } from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { cn } from "../style.js"
import { FieldHint } from "./field-parts.js"
import { Root } from "../root.js"
import { useFieldDraft } from "./hooks/use-field-draft.js"
import type { RelationDisplay } from "../lib/relation-data.js"
import { RelationPreview } from "./RelationPreview.js"
import { MultiRelation, SingleRelation, type PickerField, type Selection } from "./RelationParts.js"
import { textOf } from "../lib/text.js"
import {
  fallbackDisplay,
  useRelationDisplays,
  useRelationOptions,
  usePicker,
  useRelationTarget,
  useResolvedSelection,
  type PickerState,
  type RelationDisplays,
  type RelationTarget,
} from "./relation-state.js"

/** The picked ids as strings: every id of a many-relation, or the one id of a single one. */
function selectedIdsOf(value: unknown, isMulti: boolean): string[] {
  if (isMulti) return Array.isArray(value) ? value.map((id) => String(id)) : []
  return value ? [String(value)] : []
}

/** Picking, removing and viewing records, and how each picked one reads. */
function useSelection(props: FieldInputProps, target: RelationTarget, ctx: { picker: PickerState; displays: RelationDisplays; view: (id: string) => void }): Selection {
  const { value, onChange } = props
  const { picker, displays, view } = ctx
  const ids = selectedIdsOf(value, target.isMulti)
  return {
    ids,
    select: (id) => {
      if (target.isMulti) {
        onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id])
      } else {
        onChange(id)
        picker.closePicker()
      }
    },
    remove: (id) => { onChange(target.isMulti ? ids.filter((x) => x !== id) : null) },
    view,
    displayFor: (id) => displays.displayMap[id] ?? fallbackDisplay(id, displays.resolvingIds.has(id)),
    resolving: displays.resolvingIds,
  }
}

/** The ids as text, separated by commas, and the text as ids. */
const idsText = (value: unknown): string => (Array.isArray(value) ? value.join(", ") : textOf(value))

/**
 * A link to a person who signs in. The app cannot list them, so the person is named by their id,
 * pasted into a box: one id, or several separated by commas for a many-relation.
 */
function UserIdBox(props: FieldInputProps & { isMulti: boolean }): React.ReactElement {
  const { config, value, onChange, readOnly, isMulti, className, classNames } = props
  const { Input } = useAutoParts()
  const { draft, update } = useFieldDraft(value, onChange, idsText)
  const valueOf = (text: string): unknown => {
    const ids = text.split(",").map((id) => id.trim()).filter(Boolean)
    return isMulti ? ids : ids[0] ?? null
  }
  return (
    <Root className={className}>
      <Input id={inputId(config)} className={classNames?.control} value={draft} readOnly={readOnly} required={config.required} placeholder="User id" spellCheck={false} autoComplete="off" onChange={(e) => update(e.target.value, valueOf(e.target.value))} {...invalidProps(props)} />
      <FieldHint className={classNames?.hint}>{isMulti ? "The user ids, separated by commas" : "The id of the user"}</FieldHint>
    </Root>
  )
}

/**
 * A link to a record in another table: a picker that searches that table's records as the signed-in
 * person, so a table their rules hide shows the server's refusal and no records. A record picked is
 * read and shown in a panel.
 */
function RecordPicker(props: RelationInputProps & { target: RelationTarget }): React.ReactElement {
  const { config, readOnly, target, className, classNames, seed } = props
  const picker = usePicker(readOnly)
  const displays = useRelationDisplays(seed)
  const list = useRelationOptions(target, { open: picker.open, term: picker.term }, displays.mergeDisplay)
  const [viewing, setViewing] = useState<string | null>(null)
  const selection = useSelection(props, target, { picker, displays, view: setViewing })
  useResolvedSelection(target, selection.ids, displays)
  const field: PickerField = { label: config.label, target, selection, readOnly, classNames }
  const title = viewing ? `${config.label}: ${displays.displayMap[viewing]?.label ?? viewing}` : config.label

  return (
    <Root className={className} base="flex flex-col gap-2">
      {target.isMulti ? <MultiRelation field={field} picker={picker} list={list} /> : <SingleRelation field={field} picker={picker} list={list} />}
      {viewing !== null && <RelationPreview title={title} target={target.rawTarget} recordId={viewing} onClose={() => setViewing(null)} />}
    </Root>
  )
}

/** A relation input, with how some records already read when the caller has them to hand. */
export interface RelationInputProps extends FieldInputProps {
  seed?: Record<string, RelationDisplay> | undefined
}

export function RelationInput(props: RelationInputProps): React.ReactElement {
  const target = useRelationTarget(props.config)
  return target.isAuthUser ? <UserIdBox {...props} isMulti={target.isMulti} /> : <RecordPicker {...props} target={target} />
}
