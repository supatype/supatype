"use client"

import React from "react"
import { reportThrown } from "@supatype/client/bindings"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { modelWords } from "../model-words.js"
import { AutoInput } from "./AutoInput.js"
import { AutoSubmit } from "./AutoSubmit.js"
import { FormContext, type AutoFormClassNames, type FormView } from "./form-context.js"
import { useFormParts } from "./form-parts.js"
import { defaultFields, type FormValues } from "./record-shape.js"
import type { SaveFailure, SaveSuccess } from "./save-record.js"
import { useRecordForm, type RecordForm } from "./use-record-form.js"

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

function fieldNamed(model: ModelDetails, name: string): ModelFieldDetails {
  const field = model.fields.find((f) => f.name === name)
  if (field === undefined) throw new Error(`The model "${model.tableName}" has no field "${name}".`)
  return field
}

/** The fields drawn: those `include` names, in its order, else the model's own, less any `exclude` names. */
function chosenFields(model: ModelDetails, include: readonly string[] | undefined, exclude: readonly string[] | undefined): readonly ModelFieldDetails[] {
  const picked = include === undefined ? defaultFields(model) : include.map((name) => fieldNamed(model, name))
  return picked.filter((f) => exclude?.includes(f.name) !== true)
}

/** Run `call` with the result, reporting a callback that throws rather than losing it. */
function tell<T>(where: string, call: ((value: T) => void) | undefined, value: T): void {
  try {
    call?.(value)
  } catch (thrown) {
    reportThrown(`AutoForm ${where}`, thrown)
  }
}

/** Saves the record and tells the app how it went. */
function useSubmit(form: RecordForm, { onSuccess, onFailure }: Pick<AutoFormProps, "onSuccess" | "onFailure">): React.FormEventHandler<HTMLFormElement> {
  const { save } = form
  return React.useCallback((event) => {
    event.preventDefault()
    void save().then((result) => {
      if (!result.ok) tell("onFailure", onFailure, result.failure)
      else if (result.sent) tell("onSuccess", onSuccess, result)
    })
  }, [save, onSuccess, onFailure])
}

/** What is drawn in place of the fields while the record loads or when there is none. */
function RecordStatusText({ form, className }: { form: RecordForm; className: string | undefined }): React.ReactElement | null {
  const { Text } = useFormParts()
  if (form.status === "ready") return null
  const words = modelWords(form.model).one
  const text = form.status === "loading" ? "Loading" : form.status === "failed" ? form.loadError?.message ?? "The record could not be read." : `No ${words} was found.`
  return <Text as="div" tone={form.status === "loading" ? "muted" : "error"} role={form.status === "loading" ? "status" : "alert"} className={className}>{text}</Text>
}

interface FieldListProps {
  fields: readonly ModelFieldDetails[]
  classNames: AutoFormClassNames
}

/** The default layout: each field, then the submit button. */
function FieldList({ fields, classNames }: FieldListProps): React.ReactElement {
  return (
    <>
      <div className={classNames.fields}>
        {fields.map((f) => <AutoInput key={f.name} name={f.name} />)}
      </div>
      <div className={classNames.actions}><AutoSubmit /></div>
    </>
  )
}

function defaultTitle(form: RecordForm): string {
  return `${form.mode === "create" ? "New" : "Edit"} ${modelWords(form.model).one}`
}

/**
 * A form for one record of a model: its fields in order, each drawn by the input its type calls for,
 * checked before it is sent, and saved as the signed-in person. Pass `id` to change a record, none to
 * make one. A native `<form>` element holds it, since the set of basic parts has no form part; every
 * control inside is drawn through the parts.
 *
 * Left out of this release: nested forms for linked records, localised fields, and draft and
 * published states.
 */
export function AutoForm(props: AutoFormProps): React.ReactElement {
  const { model, include, exclude, title, submitLabel, children, className, classNames = {} } = props
  const { Text } = useFormParts()
  const form = useRecordForm(model, {
    ...(props.id !== undefined && { id: props.id }),
    ...(props.findBy !== undefined && { findBy: props.findBy }),
    ...(props.defaultValues !== undefined && { defaultValues: props.defaultValues }),
  })
  const onSubmit = useSubmit(form, props)
  const view: FormView = { form, classNames, submitLabel: submitLabel ?? (form.mode === "create" ? "Create" : "Save") }
  const heading = title === undefined ? defaultTitle(form) : title
  return (
    <FormContext.Provider value={view}>
      <form className={className} onSubmit={onSubmit} noValidate>
        {heading !== null && <Text as="div" className={classNames.title}>{heading}</Text>}
        {form.message !== null && <Text as="div" tone="error" role="alert" className={classNames.message}>{form.message}</Text>}
        <RecordStatusText form={form} className={classNames.status} />
        {form.status === "ready" && (children ?? <FieldList fields={chosenFields(form.model, include, exclude)} classNames={classNames} />)}
      </form>
    </FormContext.Provider>
  )
}
