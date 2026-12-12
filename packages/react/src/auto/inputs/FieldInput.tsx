import React from "react"
import { type FieldDisplay, type FieldInputProps, type InputClassNames, errorId, helpIdOf, inputId } from "./contract.js"
import { FieldHint } from "./field-parts.js"
import { cn, useAutoParts } from "../parts.js"
import { IconLanguages } from "./icons.js"
import { FieldError } from "../field-error.js"
import { BlocksInput } from "./BlocksInput.js"
import { BooleanInput } from "./BooleanInput.js"
import { ButtonInput } from "./ButtonInput.js"
import { CodeInput } from "./CodeInput.js"
import { ColorInput } from "./ColorInput.js"
import { CurrencyInput } from "./CurrencyInput.js"
import { DateInput } from "./DateInput.js"
import { DerivedTextInput } from "./DerivedTextInput.js"
import { DurationInput } from "./DurationInput.js"
import { FileFieldInput } from "./FileFieldInput.js"
import { GeoPointInput } from "./GeoPointInput.js"
import { HasManyInput } from "./HasManyInput.js"
import { ImageInput } from "./ImageInput.js"
import { JsonInput } from "./JsonInput.js"
import { NumberInput } from "./NumberInput.js"
import { PublishInput } from "./PublishInput.js"
import { RelationInput } from "./RelationInput.js"
import { RichTextInput } from "./RichTextInput.js"
import { SelectInput } from "./SelectInput.js"
import { SlugInput } from "./SlugInput.js"
import { TextInput } from "./TextInput.js"
import { XmlInput } from "./XmlInput.js"
import { isHasMany } from "./hooks/use-models.js"
import { useChildRelation } from "../form/child-form-context.js"
import { ChildRowsInput } from "./ChildRowsInput.js"
import type { Withheld } from "../lib/withheld.js"

/** Class names for the wrapper's own elements, and for the input inside it. */
export interface FieldClassNames {
  /** The field's name above its input. */
  label?: string | undefined
  /** The message that says why the value was refused. */
  error?: string | undefined
  /** The line of help under the input. */
  help?: string | undefined
  /** The padlock that stands in for a withheld value. */
  withheld?: string | undefined
  /** The input's own outermost element. */
  inputRoot?: string | undefined
  /** The parts inside the input. */
  input?: InputClassNames | undefined
}

export interface FieldInputWrapperProps extends Omit<FieldInputProps, "classNames" | "className" | "display" | "helpId"> {
  /** How the field is shown: its label, help line, prefix, suffix and choice words. */
  display?: FieldDisplay | undefined
  /** Set when the server withheld the value: a padlock is drawn in place of the input. */
  withheld?: Withheld | undefined
  /** The wrapper's outermost element. */
  className?: string | undefined
  classNames?: FieldClassNames | undefined
}

/** The field's name above it, starred when required and marked when translated. */
function FieldLabel({ config, meta, className }: { config: FieldInputProps["config"]; meta: boolean; className: string | undefined }): React.ReactElement {
  const { Label, Text } = useAutoParts()
  return (
    <Label htmlFor={inputId(config)} tone={meta ? "muted" : "default"} className={cn("mb-1 block", meta ? "text-[0.7rem] font-medium uppercase tracking-wide" : "text-[0.8rem] font-semibold", className)}>
      {config.label}
      {config.required && <Text tone="error" aria-label="required"> *</Text>}
      {config.localized && (
        <Text tone="accent" className="ml-1 inline-flex align-middle" title="This field is translated" aria-label="Translated field">
          <IconLanguages />
        </Text>
      )}
    </Label>
  )
}

/** A long text field: the text input, several lines. */
const TextareaInput = (props: FieldInputProps): React.ReactElement => <TextInput {...props} multiline />

/** A many-relation: the rows that point back for a has-many, otherwise the picker. */
const ManyRelationInput = (props: FieldInputProps): React.ReactElement =>
  isHasMany(props.config) ? <HasManyInput {...props} /> : <RelationInput {...props} />

/** The input for each widget name. Looked up when drawn, not built at load, so the inputs may refer to each other. */
function inputFor(widget: FieldInputProps["config"]["widget"]): (props: FieldInputProps) => React.ReactElement {
  switch (widget) {
    case "slug": return SlugInput
    case "derivedText": return DerivedTextInput
    case "textarea": return TextareaInput
    case "number": return NumberInput
    case "boolean": return BooleanInput
    case "date": case "datetime": return DateInput
    case "select": return SelectInput
    case "image": return ImageInput
    case "file": return FileFieldInput
    case "relation": return RelationInput
    case "multirelation": return ManyRelationInput
    case "richtext": return RichTextInput
    case "json": return JsonInput
    case "blocks": return BlocksInput
    case "publish": return PublishInput
    case "color": return ColorInput
    case "xml": return XmlInput
    case "code": return CodeInput
    case "currency": return CurrencyInput
    case "button": return ButtonInput
    case "duration": return DurationInput
    case "geopoint": return GeoPointInput
    case "text": case "email": case "url": case "uuid": return TextInput
  }
}

/** The input for the field's widget, with no label around it. */
export function InputForWidget(props: FieldInputProps): React.ReactElement {
  const editing = useChildRelation(props.config.name)
  // A has-one the form writes with the record has no widget of its own: the form's child rows draw it.
  if (editing?.relation.kind === "hasOne") return <ChildRowsInput {...props} editing={editing} />
  const Input = inputFor(props.config.widget)
  return <Input {...props} />
}

/** The field with the label an app gave it, when it gave one. */
function labelled(config: FieldInputProps["config"], label: string | undefined): FieldInputProps["config"] {
  return label === undefined || label === "" ? config : { ...config, label }
}

/** What the input is given of the display: all of it but the help, which the wrapper draws. */
function inputDisplay({ label, prefix, suffix, optionLabels }: FieldDisplay): NonNullable<FieldInputProps["display"]> {
  return {
    ...(label !== undefined && { label }),
    ...(prefix !== undefined && { prefix }),
    ...(suffix !== undefined && { suffix }),
    ...(optionLabels !== undefined && { optionLabels }),
  }
}

/**
 * One field of a record: its label, its input, its help line, and why it was refused when it was.
 * The input marks itself `aria-invalid` and names the help and the message in `aria-describedby`.
 * `display` changes how the field is shown: its label, help, prefix, suffix and choice words.
 */
export function FieldInput({ className, classNames, withheld, display, ...rest }: FieldInputWrapperProps): React.ReactElement {
  const { WithheldValue } = useAutoParts()
  const config = labelled(rest.config, display?.label)
  const help = display?.help === undefined || display.help === "" ? undefined : display.help
  const props = { ...rest, config, ...(display !== undefined && { display: inputDisplay(display) }), ...(help !== undefined && { helpId: helpIdOf(config) }) }
  const meta = (props.variant ?? "default") === "meta"
  const invalid = props.error !== undefined
  return (
    <div className={className}>
      <FieldLabel config={props.config} meta={meta} className={classNames?.label} />
      <div className={meta ? "mb-3" : "mb-4"}>
        {withheld === undefined
          ? <InputForWidget {...props} className={classNames?.inputRoot} classNames={classNames?.input} />
          : <WithheldValue access={withheld} id={inputId(props.config)} {...(classNames?.withheld !== undefined && { className: classNames.withheld })} />}
      </div>
      {help !== undefined && <FieldHint id={helpIdOf(props.config)} className={classNames?.help}>{help}</FieldHint>}
      {invalid && <FieldError id={errorId(props.config)} className={classNames?.error}>{props.error}</FieldError>}
    </div>
  )
}
