// The public entry of the ready-made forms and tables: `@supatype/react/auto`. The main entry
// `@supatype/react` does not re-export any of it, so an app that never imports this bundles none of
// it. Only what is listed here is public; the helpers behind it are not.

// Table and its hook
export { AutoTable, type AutoTableProps } from "./table/AutoTable.js"
export { AutoButton, type AutoButtonProps, type FunctionAction, type MutationAction } from "./table/AutoButton.js"
export { useRecordList, type ListSort, type RecordList, type RecordListOptions, type Row, type RowSelection } from "./table/use-record-list.js"
export type { TableColumn, ResolvedColumn } from "./table/columns.js"
export type { TableAction, BulkActionState } from "./table/use-bulk-action.js"
export type { ListControlActions } from "./table/use-list-controls.js"
export type { TableClassNames } from "./table/classnames.js"

// Form and its hook
export { AutoForm, type AutoFormProps } from "./form/AutoForm.js"
export { AutoInput, type AutoInputProps } from "./form/AutoInput.js"
export { AutoSubmit, type AutoSubmitProps } from "./form/AutoSubmit.js"
export { AutoVersionFields, type AutoVersionFieldsProps } from "./form/AutoVersionFields.js"
export { useRecordForm, type RecordForm, type RecordFormOptions, type RecordStatus, type SubmitEvent } from "./form/use-record-form.js"
export { useAutoField, type AutoField } from "./form/use-auto-field.js"
export type { AutoFormClassNames } from "./form/form-context.js"
export type { FieldMessages, SaveFailure, SaveResult, SaveSuccess, ValidateRecord } from "./form/save-record.js"
export type { FormMode, FormValues } from "./form/record-shape.js"

// The inputs
export { FieldInput, type FieldClassNames, type FieldInputWrapperProps } from "./inputs/FieldInput.js"
export type { FieldDisplay, FieldInputProps, InputClassNames, InputFieldConfig } from "./inputs/contract.js"
export { BlocksInput } from "./inputs/BlocksInput.js"
export { BooleanInput } from "./inputs/BooleanInput.js"
export { ButtonInput } from "./inputs/ButtonInput.js"
export { CodeInput } from "./inputs/CodeInput.js"
export { ColorInput } from "./inputs/ColorInput.js"
export { CurrencyInput } from "./inputs/CurrencyInput.js"
export { DateInput } from "./inputs/DateInput.js"
export { DerivedTextInput } from "./inputs/DerivedTextInput.js"
export { DurationInput } from "./inputs/DurationInput.js"
export { FileFieldInput } from "./inputs/FileFieldInput.js"
export { GeoPointInput } from "./inputs/GeoPointInput.js"
export { HasManyInput } from "./inputs/HasManyInput.js"
export { ImageInput } from "./inputs/ImageInput.js"
export { JsonInput } from "./inputs/JsonInput.js"
export { NumberInput } from "./inputs/NumberInput.js"
export { PublishInput } from "./inputs/PublishInput.js"
export { RelationInput } from "./inputs/RelationInput.js"
export { RichTextInput } from "./inputs/RichTextInput.js"
export { SelectInput } from "./inputs/SelectInput.js"
export { SlugInput } from "./inputs/SlugInput.js"
export { TextInput } from "./inputs/TextInput.js"
export { XmlInput } from "./inputs/XmlInput.js"

// The swappable set of basic parts
export { AutoPartsProvider, useAutoParts, type AutoParts, type AutoPartsProviderProps, type WithheldAccess } from "./parts.js"
export type { AutoEditors } from "./inputs/editors/context.js"
