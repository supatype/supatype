import type { FieldClassNames } from "../inputs/FieldInput.js"
import type { InputClassNames } from "../inputs/contract.js"
import { cn } from "../parts.js"

/** The two classes for one slot, joined; undefined when neither was given. */
export function joinClass(a: string | undefined, b: string | undefined): string | undefined {
  const joined = cn(a, b)
  return joined === "" ? undefined : joined
}

function joinInput(a: InputClassNames | undefined, b: InputClassNames | undefined): InputClassNames | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return {
    control: joinClass(a.control, b.control),
    button: joinClass(a.button, b.button),
    hint: joinClass(a.hint, b.hint),
    error: joinClass(a.error, b.error),
    item: joinClass(a.item, b.item),
  }
}

/** The slots of two sets of field class names, slot by slot, the nested input slots too. */
export function joinFieldNames(a: FieldClassNames | undefined, b: FieldClassNames | undefined): FieldClassNames | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return {
    label: joinClass(a.label, b.label),
    error: joinClass(a.error, b.error),
    withheld: joinClass(a.withheld, b.withheld),
    inputRoot: joinClass(a.inputRoot, b.inputRoot),
    input: joinInput(a.input, b.input),
  }
}
