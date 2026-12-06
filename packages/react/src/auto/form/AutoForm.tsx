"use client"

import React from "react"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { modelWords } from "../model-words.js"
import { AutoInput } from "./AutoInput.js"
import { AutoSubmit } from "./AutoSubmit.js"
import { FormControlContext, FormStateContext, type AutoFormClassNames, type FormControl, type FormState } from "./form-context.js"
import { useFormParts } from "./form-parts.js"
import { defaultFields, fieldNamed, type FormValues } from "./record-shape.js"
import type { SaveFailure, SaveSuccess } from "./save-record.js"
import { useRecordForm, type RecordForm, type RecordStatus } from "./use-record-form.js"

export interface AutoFormProps {
  /** The table the record is in, as `useQuery` takes it. */
  model: string
  /** The key of the record to change. With neither `id` nor `findBy`, the form makes a new record. */
  id?: string | number | undefined
  /** Columns that name the record to change, for a model whose key is not one column. */
  findBy?: Record<string, unknown> | undefined
  /** Draw only these fields, in this order. */
  include?: readonly string[] | undefined
  /** Leave these fields out. */
  exclude?: readonly string[] | undefined
  /** Values a new record starts with, and is written with. */
  defaultValues?: FormValues | undefined
  /** Above the fields. Defaults to "New" or "Edit" and the model's word for a record; null draws none. */
  title?: React.ReactNode
  /** The submit button's words. Defaults to "Create" for a new record and "Save" for one that exists. */
  submitLabel?: string | undefined
  /** Called after a save that wrote the record. Not called when an existing record had nothing to save. */
  onSuccess?: ((saved: SaveSuccess) => void) | undefined
  /** Called when a save did not happen: a check failed or the server refused. */
  onFailure?: ((failure: SaveFailure) => void) | undefined
  /** A layout of your own, made of `AutoInput` and `AutoSubmit`. Replaces the fields and the button. */
  children?: React.ReactNode
  /** The form's outermost element. */
  className?: string | undefined
  classNames?: AutoFormClassNames | undefined
}

/** The fields drawn: those `include` names, in its order, else the model's own, less any `exclude` names. */
function chosenFields(model: ModelDetails, include: readonly string[] | undefined, exclude: readonly string[] | undefined): readonly ModelFieldDetails[] {
  const picked = include === undefined ? defaultFields(model) : include.map((name) => fieldNamed(model, name))
  return picked.filter((f) => exclude?.includes(f.name) !== true)
}

type NotReady = Exclude<RecordStatus, "ready">

/** How each way the record can be not ready is said. */
const STATUS_LOOK: Record<NotReady, { tone: "muted" | "error"; role: "status" | "alert"; text: (form: RecordForm) => string }> = {
  loading: { tone: "muted", role: "status", text: () => "Loading" },
  failed: { tone: "error", role: "alert", text: (form) => form.loadError?.message ?? "The record could not be read." },
  missing: { tone: "error", role: "alert", text: (form) => `No ${modelWords(form.model).one} was found.` },
}

/** What is drawn in place of the fields while the record loads or when there is none. */
function RecordStatusText({ form, className }: { form: RecordForm; className: string | undefined }): React.ReactElement | null {
  const { Text } = useFormParts()
  if (form.status === "ready") return null
  const look = STATUS_LOOK[form.status]
  return <Text as="div" tone={look.tone} role={look.role} className={className}>{look.text(form)}</Text>
}

interface FieldListProps {
  fields: readonly ModelFieldDetails[]
  classNames: AutoFormClassNames
}

/** The default layout: each field, then the submit button. */
function FieldList({ fields, classNames }: FieldListProps): React.ReactElement {
  const { Surface } = useFormParts()
  return (
    <>
      <Surface className={classNames.fields}>
        {fields.map((f) => <AutoInput key={f.name} name={f.name} />)}
      </Surface>
      <Surface className={classNames.actions}><AutoSubmit /></Surface>
    </>
  )
}

function defaultTitle(form: RecordForm): string {
  return `${form.mode === "create" ? "New" : "Edit"} ${modelWords(form.model).one}`
}

const NO_CLASS_NAMES: AutoFormClassNames = {}

/** The parts of the form that do not change as the person types, held still so the inputs are not redrawn for them. */
function useControl(form: RecordForm, classNames: AutoFormClassNames, submitLabel: string | undefined): FormControl {
  const { model, mode, recordKey, setValue } = form
  const label = submitLabel ?? (mode === "create" ? "Create" : "Save")
  return React.useMemo(() => ({ model, mode, recordKey, setValue, classNames, submitLabel: label }), [model, mode, recordKey, setValue, classNames, label])
}

function useStateValue(form: RecordForm): FormState {
  const { values, errors, saving } = form
  return React.useMemo(() => ({ values, errors, saving }), [values, errors, saving])
}

/**
 * A form for one record of a model: its fields in order, each drawn by the input its type calls for,
 * checked before it is sent, and saved as the signed-in person. Pass `id` to change a record, none to
 * make one. A native `<form>` element holds it, since the set of basic parts has no form part; every
 * other element is drawn through the parts.
 *
 * Left out of this release: nested forms for linked records, localised fields, and draft and
 * published states.
 */
export function AutoForm(props: AutoFormProps): React.ReactElement {
  const { model, include, exclude, title, submitLabel, children, className, classNames = NO_CLASS_NAMES, onSuccess, onFailure } = props
  const { Text } = useFormParts()
  const form = useRecordForm(model, {
    ...(props.id !== undefined && { id: props.id }),
    ...(props.findBy !== undefined && { findBy: props.findBy }),
    ...(props.defaultValues !== undefined && { defaultValues: props.defaultValues }),
    onSuccess,
    onFailure,
  })
  const control = useControl(form, classNames, submitLabel)
  const state = useStateValue(form)
  const heading = title === undefined ? defaultTitle(form) : title
  return (
    <FormControlContext.Provider value={control}>
      <FormStateContext.Provider value={state}>
        <form className={className} onSubmit={form.handleSubmit} noValidate>
          {heading !== null && <Text as="div" className={classNames.title}>{heading}</Text>}
          {form.message !== null && <Text as="div" tone="error" role="alert" className={classNames.message}>{form.message}</Text>}
          <RecordStatusText form={form} className={classNames.status} />
          {form.status === "ready" && (children ?? <FieldList fields={chosenFields(form.model, include, exclude)} classNames={classNames} />)}
        </form>
      </FormStateContext.Provider>
    </FormControlContext.Provider>
  )
}
