"use client"

import React from "react"
import type { ModelDetails, ModelFieldDetails } from "@supatype/common/model-details"
import { FieldError } from "../field-error.js"
import { useAutoParts } from "../parts.js"
import { AutoInput } from "./AutoInput.js"
import { AutoSubmit } from "./AutoSubmit.js"
import { AutoVersionFields } from "./AutoVersionFields.js"
import { ChildRowsContext } from "./child-form-context.js"
import { RichTextImageBucketContext, RichTextImageHostsContext } from "../inputs/editors/context.js"
import { FormControlContext, FormStateContext, type AutoFormClassNames, type FormControl, type FormState } from "./form-context.js"
import { defaultFields, fieldNamed, type FormValues } from "./record-shape.js"
import type { SaveFailure, SaveSuccess, ValidateRecord } from "./save-record.js"
import type { RecordSource } from "./use-loaded-record.js"
import { useRecordForm, type RecordForm, type RecordFormOptions, type RecordStatus } from "./use-record-form.js"

export interface AutoFormProps {
  /** The table the record is in, as `useQuery` takes it. */
  model: string
  /** The key of the record to change. With none of `id`, `findBy` and `record`, the form makes a new record. */
  id?: string | number | undefined
  /** Columns that name the record to change, for a model whose key is not one column. */
  findBy?: Record<string, unknown> | undefined
  /** A row you already hold, by column, to edit without reading it again. Not to be given with `id` or `findBy`. */
  record?: FormValues | undefined
  /** With `record`: the columns a field rule may withhold, as a read of the record gave them. Without it a withheld value looks empty. */
  maskedFields?: RecordSource["maskedFields"]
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
  /** Ask the server for the saved row back: `onSuccess` gets it as `record`, and a new record becomes the one being edited. Fails for a person who may add a row but not read it. */
  returnRecord?: boolean | undefined
  /** The app's own check, run on save after the built-in checks and before anything is sent: a message by field name, or nothing when all is well. May be async. */
  validate?: ValidateRecord | undefined
  /** Called after a save, with `changed` false when an existing record had nothing to write and nothing was sent. */
  onSuccess?: ((saved: SaveSuccess) => void) | undefined
  /** Called when a save did not happen: a check failed or the server refused. */
  onFailure?: ((failure: SaveFailure) => void) | undefined
  /** Draw the version fields (how big the change is, and what changed) above the submit button, for a model that labels its versions. Sent with the save. Off by default. */
  versionFields?: boolean | undefined
  /** The version of the record the person read: a save is refused when the record has moved on since. A label such as "1.0.1" for a model that labels its versions, else the integer version. */
  expectedVersion?: string | number | undefined
  /** A layout of your own, made of `AutoInput` and `AutoSubmit`. Replaces the fields and the button. */
  children?: React.ReactNode
  /**
   * The storage bucket a rich text field uploads images to and picks them from, under the field's
   * name. The person filling the form must be allowed to write to it. Without it a rich text field
   * offers no image, and the images a document already holds still show.
   */
  imageBucket?: string | undefined
  /**
   * The other sites a rich text field may link an image from, such as `images.unsplash.com`. Each
   * adds a link box to the image dialog that takes an https address on one of them.
   */
  imageHosts?: readonly string[] | undefined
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
const STATUS_TEXT: Record<NotReady, (form: RecordForm) => string> = {
  loading: () => "Loading",
  failed: (form) => form.loadError?.message ?? "The record could not be read.",
  missing: (form) => `No ${form.model.label} was found.`,
}

/** What is drawn in place of the fields while the record loads or when there is none. */
function RecordStatusText({ form, className }: { form: RecordForm; className: string | undefined }): React.ReactElement | null {
  const { Text } = useAutoParts()
  if (form.status === "ready") return null
  const text = STATUS_TEXT[form.status](form)
  if (form.status === "loading") return <Text as="div" tone="muted" role="status" className={className}>{text}</Text>
  return <FieldError as="div" className={className}>{text}</FieldError>
}

interface FieldListProps {
  fields: readonly ModelFieldDetails[]
  classNames: AutoFormClassNames
  versionFields: boolean
}

/** The default layout: each field, then the submit button. */
function FieldList({ fields, classNames, versionFields }: FieldListProps): React.ReactElement {
  const { Surface } = useAutoParts()
  return (
    <>
      <Surface className={classNames.fields}>
        {fields.map((f) => <AutoInput key={f.name} name={f.name} />)}
      </Surface>
      {versionFields && <AutoVersionFields />}
      <Surface className={classNames.actions}><AutoSubmit /></Surface>
    </>
  )
}

function defaultTitle(form: RecordForm): string {
  return `${form.mode === "create" ? "New" : "Edit"} ${form.model.label}`
}

const NO_CLASS_NAMES: AutoFormClassNames = {}

/** The parts of the form that do not change as the person types, held still so the inputs are not redrawn for them. */
function useControl(form: RecordForm, classNames: AutoFormClassNames, submitLabel: string | undefined): FormControl {
  const { model, mode, recordKey, setValue, setVersion } = form
  const label = submitLabel ?? (mode === "create" ? "Create" : "Save")
  return React.useMemo(() => ({ model, mode, recordKey, setValue, setVersion, classNames, submitLabel: label }), [model, mode, recordKey, setValue, setVersion, classNames, label])
}

function useStateValue(form: RecordForm): FormState {
  const { values, errors, withheld, version, saving } = form
  return React.useMemo(() => ({ values, errors, withheld, version, saving }), [values, errors, withheld, version, saving])
}

/** The props that are the hook's options, left out when not given so the hook's own defaults apply. */
function optionsOf(props: AutoFormProps): RecordFormOptions {
  return {
    ...(props.id !== undefined && { id: props.id }),
    ...(props.findBy !== undefined && { findBy: props.findBy }),
    ...(props.record !== undefined && { record: props.record }),
    ...(props.maskedFields !== undefined && { maskedFields: props.maskedFields }),
    ...(props.defaultValues !== undefined && { defaultValues: props.defaultValues }),
    ...(props.returnRecord !== undefined && { returnRecord: props.returnRecord }),
    ...(props.validate !== undefined && { validate: props.validate }),
    ...(props.expectedVersion !== undefined && { expectedVersion: props.expectedVersion }),
    onSuccess: props.onSuccess,
    onFailure: props.onFailure,
  }
}

/**
 * A form for one record of a model: its fields in order, each drawn by the input its type calls for,
 * checked before it is sent, and saved as the signed-in person. Pass `id` to change a record, none to
 * make one. A native `<form>` element holds it, since the set of basic parts has no form part; every
 * other element is drawn through the parts.
 *
 * A model whose schema lists `children` gets those relations as editable rows (a has-many as an
 * inline table, a has-one as a sub-form), saved with the record in one request. `versionFields`
 * adds how the save is versioned. Left out: localised fields, and draft and published states.
 */
export function AutoForm(props: AutoFormProps): React.ReactElement {
  const { model, include, exclude, title, submitLabel, children, className, classNames = NO_CLASS_NAMES } = props
  const { Text } = useAutoParts()
  const form = useRecordForm(model, optionsOf(props))
  const control = useControl(form, classNames, submitLabel)
  const state = useStateValue(form)
  const heading = title === undefined ? defaultTitle(form) : title
  return (
    <FormControlContext.Provider value={control}>
      <FormStateContext.Provider value={state}>
        <ChildRowsContext.Provider value={form.childRows}>
        <RichTextImageBucketContext.Provider value={props.imageBucket}>
        <RichTextImageHostsContext.Provider value={props.imageHosts}>
        <form className={className} onSubmit={form.handleSubmit} noValidate>
          {heading !== null && <Text as="div" className={classNames.title}>{heading}</Text>}
          {form.message !== null && <FieldError as="div" className={classNames.message}>{form.message}</FieldError>}
          <RecordStatusText form={form} className={classNames.status} />
          {form.status === "ready" && (children ?? <FieldList fields={chosenFields(form.model, include, exclude)} classNames={classNames} versionFields={props.versionFields === true} />)}
        </form>
        </RichTextImageHostsContext.Provider>
        </RichTextImageBucketContext.Provider>
        </ChildRowsContext.Provider>
      </FormStateContext.Provider>
    </FormControlContext.Provider>
  )
}
