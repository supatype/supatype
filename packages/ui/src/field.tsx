// Label, id and error wiring shared by the form controls (Input, Select, Textarea, Checkbox).
import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

type AriaInvalid = React.AriaAttributes["aria-invalid"]

/** The caller's props that the field wiring reads and then overrides on the control. */
export interface FieldAttrs {
  id?: string | undefined
  "aria-describedby"?: string | undefined
  "aria-invalid"?: AriaInvalid | undefined
}

/** The words around a control: its label and its error text. */
export interface FieldText {
  label: string | undefined
  error: string | undefined
  /** True when the label is drawn elsewhere: the control is named by it (aria-label) and no label element is drawn. */
  labelHidden?: boolean | undefined
  /** Short text before and after the box. */
  prefix?: React.ReactNode
  suffix?: React.ReactNode
}

/** What Input, Select and Textarea take beyond the native props: words beside the box, and a label that is named but not drawn. */
export interface FieldExtras {
  /** The label is drawn elsewhere: name the control with it and draw no label element of its own. */
  labelHidden?: boolean | undefined
  /** Short text before the box, such as a currency sign. */
  prefix?: React.ReactNode
  /** Short text after the box, such as a unit. */
  suffix?: React.ReactNode
}

/** A control's ids, and the attributes to spread on the native control after the caller's props. */
export interface Field extends FieldText {
  errorId: string | undefined
  /** The ids of the prefix and suffix text, when they are drawn. */
  prefixId: string | undefined
  suffixId: string | undefined
  control: { id: string; "aria-describedby": string | undefined; "aria-invalid": AriaInvalid | undefined; "aria-label"?: string }
}

/** The border, fill and text colours of a boxed control, in light and dark. */
export const FIELD_COLORS = [tk.borderInput, tk.bgBackground, tk.textForeground, tk.placeholderTextPlaceholder]

/**
 * A control that cannot be edited has to look it, or it reads as a field left blank. An invalid one
 * is red whenever aria-invalid says so, with or without an `error` prop.
 */
export const FIELD_STATES = ["disabled:cursor-not-allowed", tk.disabledBgMuted, tk.disabledTextSubtleForeground, tk.invalidBorderDestructiveText]

/** The border, fill, text and focus ring every boxed control (Input, Select, Textarea) wears. */
export const FIELD_FRAME = [
  "rounded-lg border text-sm transition-colors",
  ...FIELD_COLORS,
  ...FIELD_STATES,
  "focus:outline-none focus:ring-1",
  tk.focusBorderRing,
  tk.focusRingRing,
]

/** Added to {@link FIELD_FRAME} while the control has an error. */
export const FIELD_ERROR = cn(tk.borderDestructiveText, tk.focusBorderDestructiveText, tk.focusRingDestructiveText)

/** The caller's aria-describedby, with the ids of the prefix, suffix and error text added when there are any. */
function describedBy(callerValue: string | undefined, ...ids: Array<string | undefined>): string | undefined {
  const all = [callerValue, ...ids].filter((value) => value !== undefined && value !== "")
  return all.length > 0 ? all.join(" ") : undefined
}

function hasText(node: React.ReactNode): boolean {
  return node !== undefined && node !== null && node !== false && node !== ""
}

/**
 * Ids and ARIA for one control. useId, not a slug of the label: two controls labelled the same
 * would share an id. A caller's `id` wins, and its aria-describedby is kept beside the error's.
 */
export function useField(attrs: FieldAttrs, text: FieldText): Field {
  const generatedId = React.useId()
  const id = attrs.id ?? generatedId
  const errorId = text.error ? `${id}-error` : undefined
  const invalid = attrs["aria-invalid"] ?? (text.error ? true : undefined)
  const named = text.labelHidden === true && text.label ? { "aria-label": text.label } : {}
  const prefixId = hasText(text.prefix) ? `${id}-prefix` : undefined
  const suffixId = hasText(text.suffix) ? `${id}-suffix` : undefined
  const described = describedBy(attrs["aria-describedby"], prefixId, suffixId, errorId)
  return { ...text, errorId, prefixId, suffixId, control: { id, "aria-describedby": described, "aria-invalid": invalid, ...named } }
}

/** The field's label, pointing at its control, or nothing when it has none. */
export function FieldLabel({ field }: { field: Field }): React.ReactElement | null {
  if (!field.label || field.labelHidden === true) return null
  return (
    <label htmlFor={field.control.id} className={cn("text-sm font-medium", tk.textSecondaryForeground)}>
      {field.label}
    </label>
  )
}

/** The field's error text, which the control names in aria-describedby, or nothing. */
export function FieldError({ field }: { field: Field }): React.ReactElement | null {
  if (!field.error) return null
  return <p id={field.errorId} className={cn("text-sm", tk.textDestructiveText)}>{field.error}</p>
}

/** The short text beside a box, which the control names in aria-describedby. */
function Addon({ id, children }: { id: string; children: React.ReactNode }): React.ReactElement {
  return <span id={id} className={cn("shrink-0 text-sm", tk.textMutedForeground)}>{children}</span>
}

/** A box with its prefix before it and its suffix after it, when it has either. */
function Addons({ field, children }: { field: Field; children: React.ReactNode }): React.ReactElement {
  if (field.prefixId === undefined && field.suffixId === undefined) return <>{children}</>
  return (
    <div className="flex items-center gap-2">
      {field.prefixId !== undefined && <Addon id={field.prefixId}>{field.prefix}</Addon>}
      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      {field.suffixId !== undefined && <Addon id={field.suffixId}>{field.suffix}</Addon>}
    </div>
  )
}

/** A label over its control (with its prefix and suffix) over the error text: the layout of Input, Select and Textarea. */
export function FieldLayout({ field, children }: { field: Field; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel field={field} />
      <Addons field={field}>{children}</Addons>
      <FieldError field={field} />
    </div>
  )
}
