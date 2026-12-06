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

/** `aria-invalid` and `aria-describedby` for a control whose field was refused, and nothing when it was not. */
export function invalidProps(props: Pick<FieldInputProps, "config" | "error">): { "aria-invalid"?: true; "aria-describedby"?: string } {
  if (props.error === undefined) return {}
  return { "aria-invalid": true, "aria-describedby": errorId(props.config) }
}
