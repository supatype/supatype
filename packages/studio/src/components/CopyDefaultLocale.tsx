import React, { useContext, useState } from "react"
import type { FieldConfig } from "../config.js"
import { LocaleContext } from "../hooks/useLocale.js"
import { canCopyDefault, changedFieldNames, copyDefaultLocale, type LocaleCopy } from "../lib/copy-default-locale.js"
import { Button, Dialog, DestructiveAnswers } from "./ui.js"

/**
 * Where the copy goes. A form takes it as the form's own changes, `onChange` called once for each
 * field the copy changes. A target that must write every value in one step (a block, whose fields are
 * one entry) takes `onCopy`, called once with all the values. Nothing is written until either is.
 */
export type CopyWrite =
  | { onChange: (name: string, value: unknown) => void; onCopy?: never }
  | { onCopy: (data: Record<string, unknown>) => void; onChange?: never }

/** The values whose localised fields are copied, and where the copy goes. */
export type CopyTarget = CopyWrite & {
  fields: readonly FieldConfig[]
  data: Record<string, unknown>
}

function writeCopy(target: CopyTarget, data: Record<string, unknown>): void {
  if (target.onCopy !== undefined) {
    target.onCopy(data)
    return
  }
  for (const name of changedFieldNames(target.data, data)) target.onChange(name, data[name])
}

/** What the person is asked before a copy replaces something. */
function OverwriteQuestion({ copy, what, onAnswer, onClose }: { copy: LocaleCopy; what: string; onAnswer: () => void; onClose: () => void }): React.ReactElement {
  return (
    <Dialog role="alertdialog" title="Replace what is already here?" actions={<DestructiveAnswers label="Replace" act={onAnswer} onClose={onClose} />}>
      <p>Copying the default language into {what} replaces what these fields hold now: {copy.overwrites.join(", ")}.</p>
      <p>The copy is a draft change. It is not published until you publish.</p>
    </Dialog>
  )
}

/**
 * "Copy from default language": puts the default language's value in the language being edited, for
 * every localised field it is given. It asks before replacing a value that is not empty and never
 * runs by itself. Shown only in a project with more than one language, while a non-default one is edited.
 */
export function CopyDefaultLocale({ target, what, size = "xs" }: { target: CopyTarget; what: string; size?: "xs" | "md" }): React.ReactElement | null {
  const locale = useContext(LocaleContext)
  const [asking, setAsking] = useState<LocaleCopy | null>(null)
  if (locale === null) return null
  const pair = { current: locale.currentLocale, default: locale.defaultLocale }
  if (!canCopyDefault(locale.locales, pair)) return null
  const copy = copyDefaultLocale(target.fields, target.data, pair)
  if (copy.changed === 0 && asking === null) return null
  const run = (): void => {
    if (copy.overwrites.length > 0) setAsking(copy)
    else writeCopy(target, copy.data)
  }
  return (
    <>
      <Button type="button" size={size} onClick={run}>Copy from default language</Button>
      {asking !== null && (
        <OverwriteQuestion copy={asking} what={what} onAnswer={() => { writeCopy(target, asking.data) }} onClose={() => { setAsking(null) }} />
      )}
    </>
  )
}
