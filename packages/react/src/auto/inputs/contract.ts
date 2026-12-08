import type { ModelFieldDetails } from "@supatype/common/model-details"

/** The field an input edits: one field of the model details document the provider was given. */
export type InputFieldConfig = ModelFieldDetails

/**
 * Class names for the parts of an input, in the way `@supatype/react-auth` gives its forms slots.
 * `className` on an input reaches its outermost element; these reach what is inside. An input
 * uses the slots it has the element for and ignores the rest.
 */
export interface InputClassNames {
  /** Each text, number, date, select or other box the person types into or picks with. */
  control?: string | undefined
  /** Each button, whatever it does. */
  button?: string | undefined
  /** The line under an input that says what a value means, or how much of a limit is used. */
  hint?: string | undefined
  /** The message that says why a value was refused. */
  error?: string | undefined
  /** Each repeated element: a block, a picked record, a stored file. */
  item?: string | undefined
}

/**
 * How one field is shown, beyond what the model details say. `AutoInput` fills it from its own
 * props; an app that draws `FieldInput` itself passes it the same way.
 */
export interface FieldDisplay {
  /** Replaces the field's label. */
  label?: string | undefined
  /** A line of help under the input, named by the input's `aria-describedby`. */
  help?: string | undefined
  /** Short text before the box. */
  prefix?: string | undefined
  /** Short text after the box, such as a unit. */
  suffix?: string | undefined
  /** The words shown for a saved choice, by value. A value left out shows as saved when it has a capital letter, and with its underscores and hyphens read as spaces otherwise. */
  optionLabels?: Readonly<Record<string, string>> | undefined
}

/**
 * What every input is given. `value` is the field's stored value as the form holds it, and
 * `onChange` hands the form the next one; an input never writes anywhere itself, except the four
 * that read or upload through the client: linked record, has-many, file and image.
 */
export interface FieldInputProps {
  config: InputFieldConfig
  value: unknown
  onChange: (value: unknown) => void
  readOnly: boolean
  /** The whole record, for an input made from other fields (a slug from the title). */
  record?: Record<string, unknown> | undefined
  currentLocale?: string | undefined
  defaultLocale?: string | undefined
  /** Bumps when the loaded record changes, so a slug or derived text starts following its source again. */
  recordSyncKey?: string | undefined
  /** True for a new record: a slug then tracks its source as it is typed. */
  slugFollowSource?: boolean | undefined
  /** "meta" is the compact read-only look for a side panel. */
  variant?: "default" | "meta" | undefined
  /** Why the field's value was refused, shown under it by the wrapper and named by the input's own `aria-describedby`. */
  error?: string | undefined
  /** The label, prefix, suffix and choice words this field is shown with. The help line is the wrapper's, drawn by `FieldInput`. */
  display?: Omit<FieldDisplay, "help"> | undefined
  /** The id of the help line the wrapper drew for this field, which the input names in `aria-describedby`. Only `FieldInput` sets it. */
  helpId?: string | undefined
  /** The default locale's text, shown while the active locale has none of its own. */
  localePlaceholder?: string | undefined
  className?: string | undefined
  classNames?: InputClassNames | undefined
}

/** The id of the element an input is labelled by and a form scrolls to: one per field name. */
export function inputId(config: InputFieldConfig): string {
  return `field-${config.name}`
}

/** The id of the element that shows why a field was refused. */
export function errorId(config: InputFieldConfig): string {
  return `field-${config.name}-error`
}

/** The id of the element that shows a field's help text. */
export function helpIdOf(config: InputFieldConfig): string {
  return `field-${config.name}-help`
}

/**
 * The ids a control is described by: the wrapper's help line when it drew one, whatever `extra` ids
 * the input has of its own (a message about what was typed), and the refusal when there is one.
 * Undefined when there is nothing to name.
 */
export function describedByOf(props: Pick<FieldInputProps, "config" | "error" | "helpId">, ...extra: Array<string | undefined>): string | undefined {
  const ids = [props.helpId, ...extra, props.error === undefined ? undefined : errorId(props.config)].filter((id): id is string => id !== undefined)
  return ids.length > 0 ? ids.join(" ") : undefined
}

/** `aria-invalid` for a refused field, and `aria-describedby` naming its help text and its refusal, when it has them. */
export function invalidProps(props: Pick<FieldInputProps, "config" | "error" | "helpId">): { "aria-invalid"?: true; "aria-describedby"?: string } {
  const describedBy = describedByOf(props)
  return {
    ...(props.error !== undefined && { "aria-invalid": true as const }),
    ...(describedBy !== undefined && { "aria-describedby": describedBy }),
  }
}

/**
 * What the field's main box is given on top of `invalidProps`: the field's label for the part to
 * name the box with (the wrapper draws the visible one), and the prefix and suffix to draw beside it.
 */
export function boxProps(props: Pick<FieldInputProps, "config" | "error" | "helpId" | "display">): ReturnType<typeof invalidProps> & { label: string; labelHidden: true; prefix?: string; suffix?: string } {
  const { prefix, suffix } = props.display ?? {}
  return {
    ...invalidProps(props),
    label: props.config.label,
    labelHidden: true,
    ...(prefix !== undefined && { prefix }),
    ...(suffix !== undefined && { suffix }),
  }
}
