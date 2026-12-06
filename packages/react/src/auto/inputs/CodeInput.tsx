import React from "react"
import { type FieldInputProps } from "./contract.js"
import { CodeEditorSlot } from "./editors/CodeEditorSlot.js"
import { editorFieldProps, languageOf } from "./editors/types.js"
import { FieldHint } from "./field-parts.js"
import { Root } from "../root.js"
import { isJsonObject } from "@supatype/common/record-checks"
import { stringOf } from "../lib/text.js"

/**
 * Editor for a `Code<Lang>` field, `{ lang, source }` stored as JSONB.
 *
 * The value is an object, not a string, so this edits `source` and leaves `lang` as the schema
 * declared it. Without this input the field falls to the raw JSON editor, where a snippet is a
 * single escaped line and every newline is a literal `\n`.
 */
export function CodeInput(props: FieldInputProps): React.ReactElement {
  const { value, onChange, className, classNames } = props
  const current = isJsonObject(value) ? value : {}
  const lang = stringOf(current["lang"])
  const source = stringOf(current["source"])
  const language = languageOf(lang)

  return (
    <Root className={className}>
      {/* `lang` is carried through unchanged: it comes from the schema, and dropping it here
          would rewrite the row's shape on every keystroke. */}
      <CodeEditorSlot
        {...editorFieldProps(props)}
        value={source}
        language={language}
        onChange={(next) => { onChange({ ...current, source: next }) }}
      />
      {lang !== "" && <FieldHint className={classNames?.hint}>{lang}{language === undefined && ", no highlighter for this language"}</FieldHint>}
    </Root>
  )
}
