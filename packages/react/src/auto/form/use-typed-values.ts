import { useCallback, useMemo } from "react"
import type { ModelDetails } from "@supatype/common/model-details"
import { maskedScopes, type Withheld } from "../lib/withheld.js"
import { changedFields, formValuesOf, sameValue, withheldFields, type FormValues } from "./record-shape.js"
import type { Loaded } from "./use-loaded-record.js"
import { useKeyed } from "./use-keyed.js"

const NO_EDITS: FormValues = {}
const NOTHING_WITHHELD: Readonly<Record<string, Withheld>> = {}

/** What a form holds of one record at one moment: what is typed over what was read, and what a save would send. */
export interface Derived {
  values: FormValues
  edits: FormValues
  changed: FormValues
  toWrite: FormValues
}

/** What a form holds of one record, and how it is changed. */
export interface Typed extends Derived {
  withheld: Readonly<Record<string, Withheld>>
  setValue(name: string, value: unknown): void
  /** Forgets what was sent, but not what has been typed since. */
  forget(sent: FormValues): void
  /** Takes what was written as what the record now holds, for a record the app handed in and no read will refresh. */
  remember(written: FormValues): void
  /** Keeps what is typed for the record the form is about to move to, named by its `recordKeyOf`. */
  moveTo(key: string): void
  /** As of now, including values set in this tick and not yet drawn. */
  now(): Derived
}

/** `edits` without each entry that still holds what `sent` has for it. */
function withoutSent(edits: FormValues, sent: FormValues): FormValues {
  return Object.fromEntries(Object.entries(edits).filter(([name, value]) => !(name in sent && sameValue(sent[name], value))))
}

interface Basis {
  model: ModelDetails
  mode: Loaded["mode"]
  base: FormValues
  defaults: FormValues
  withheld: Readonly<Record<string, Withheld>>
}

function derive({ model, mode, base, defaults, withheld }: Basis, edits: FormValues): Derived {
  const changed = mode === "edit" ? changedFields(model, base, edits, withheld) : edits
  return { values: { ...base, ...edits }, edits, changed, toWrite: mode === "edit" ? changed : { ...defaults, ...edits } }
}

/** What a read record starts a form with: its values, under what a save of an app-supplied record has written since. */
function useBase(model: ModelDetails, loaded: Loaded, defaults: FormValues): { base: FormValues; remember(written: FormValues): void } {
  const written = useKeyed<FormValues>(`${loaded.key}#${loaded.version}`, NO_EDITS)
  const { mode, row } = loaded
  const base = useMemo(() => {
    if (mode === "create") return defaults
    return row === undefined ? NO_EDITS : { ...formValuesOf(model, row), ...written.value }
  }, [model, mode, row, defaults, written.value])
  const set = written.set
  const remember = useCallback((now: FormValues) => { set((was) => ({ ...was, ...now })) }, [set])
  return { base, remember }
}

export function useTypedValues(model: ModelDetails, loaded: Loaded, defaults: FormValues): Typed {
  const typing = useKeyed<FormValues>(loaded.key, NO_EDITS)
  const { base, remember } = useBase(model, loaded, defaults)
  const scopes = useMemo(() => maskedScopes(loaded.maskedFields), [loaded.maskedFields])
  const withheld = useMemo(() => (loaded.mode === "edit" ? withheldFields(model, base, scopes) : NOTHING_WITHHELD), [model, loaded.mode, scopes, base])
  const basis = useMemo<Basis>(() => ({ model, mode: loaded.mode, base, defaults, withheld }), [model, loaded.mode, base, defaults, withheld])
  const shown = useMemo(() => derive(basis, typing.value), [basis, typing.value])
  const { set, read, moveTo } = typing
  const setValue = useCallback((name: string, value: unknown) => { set((now) => ({ ...now, [name]: value })) }, [set])
  const forget = useCallback((sent: FormValues) => { set((now) => withoutSent(now, sent)) }, [set])
  const now = (): Derived => (read() === typing.value ? shown : derive(basis, read()))
  return { ...shown, withheld, setValue, forget, remember, moveTo, now }
}
