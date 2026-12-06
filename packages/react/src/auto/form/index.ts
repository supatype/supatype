// The record form: a hook, a ready-made form and the pieces of a custom layout. Internal until the
// public entry for the auto parts exists: nothing here is exported from the package.
export { AutoForm, type AutoFormProps } from "./AutoForm.js"
export { AutoInput, type AutoInputProps } from "./AutoInput.js"
export { AutoSubmit, type AutoSubmitProps } from "./AutoSubmit.js"
export type { AutoFormClassNames } from "./form-context.js"
export { useRecordForm, type RecordForm, type RecordFormOptions, type RecordStatus, type SubmitEvent } from "./use-record-form.js"
export type { SaveFailure, SaveResult, SaveSuccess } from "./save-record.js"
export type { FormMode, FormValues } from "./record-shape.js"
