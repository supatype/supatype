import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { CodeEditorSlot } from "./editors/CodeEditorSlot.js"
import { languageOf } from "./editors/types.js"
import { FieldHint, Root } from "./field-parts.js"
import { isJsonObject } from "./lib/json.js"

/**
 * Editor for a `Code<Lang>` field, `{ lang, source }` stored as JSONB.
 *
 * The value is an object, not a string, so this edits `source` and leaves `lang` as the schema
 * declared it. Without this input the field falls to the raw JSON editor, where a snippet is a
 * single escaped line and every newline is a literal `\n`.
 */
export function CodeInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const current = isJsonObject(value) ? value : {}
  const lang = typeof current["lang"] === "string" ? current["lang"] : ""
  const source = typeof current["source"] === "string" ? current["source"] : ""
  const language = languageOf(lang)

  return (
    <Root className={className}>
      {/* `lang` is carried through unchanged: it comes from the schema, and dropping it here
          would rewrite the row's shape on every keystroke. */}
      <CodeEditorSlot
        id={inputId(config)}
        label={config.label}
        value={source}
        language={language}
        readOnly={readOnly}
        onChange={(next) => { onChange({ ...current, source: next }) }}
        className={classNames?.control}
        invalid={props.error !== undefined}
        describedBy={invalidProps(props)["aria-describedby"]}
      />
      {lang !== "" && <FieldHint className={classNames?.hint}>{lang}{language === undefined && ", no highlighter for this language"}</FieldHint>}
    </Root>
  )
}
