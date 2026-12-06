import React from "react"
import { type FieldInputProps, inputId, invalidProps } from "./contract.js"
import { useInputParts } from "./parts.js"
import { readScalarFromRecord } from "./lib/read-record-scalar.js"
import { applyComputedTemplate, fieldNamesInComputedTemplate } from "./lib/preview-template.js"
import { isJsonObject } from "./lib/json.js"
import { CharCount, RefillButton, Root } from "./field-parts.js"
import { useDerivedField } from "./hooks/use-derived-field.js"

function isSerializedEditorRoot(v: unknown): v is { root: object } {
  return isJsonObject(v) && typeof v["root"] === "object" && v["root"] !== null
}

function collectLexicalText(n: unknown): string {
  if (!isJsonObject(n)) return ""
  let out = typeof n["text"] === "string" ? n["text"] : ""
  const kids = n["children"]
  if (Array.isArray(kids)) {
    for (const c of kids) out += collectLexicalText(c)
  }
  return out
}

function previewFromDraftField(record: Record<string, unknown> | undefined, field: string, locales: Pick<FieldInputProps, "currentLocale" | "defaultLocale">): string {
  const { currentLocale, defaultLocale } = locales
  const raw = record?.[field]
  if (raw === null || raw === undefined) return ""
  if (typeof raw === "string" || typeof raw === "number" || typeof raw === "bigint") return String(raw)
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.toISOString()
  if (!isJsonObject(raw)) return ""
  // A saved rich text document is `{ root: ... }`, not `{ [locale]: ... }`: detect it before a locale map.
  if (isSerializedEditorRoot(raw)) return collectLexicalText(raw.root).trim()
  if (!currentLocale || !defaultLocale) return ""
  const picked = raw[currentLocale] ?? raw[defaultLocale]
  if (typeof picked === "string" || typeof picked === "number") return String(picked)
  return isSerializedEditorRoot(picked) ? collectLexicalText(picked.root).trim() : ""
}

function truncatePreview(joined: string, maxLen: number): string {
  const trimmed = joined.replace(/\s+/g, " ").trim()
  if (trimmed.length <= maxLen) return trimmed
  return trimmed.slice(0, Math.max(0, maxLen - 1)).trimEnd() + "…"
}

/** What a derived text field is made from, read from its options. */
interface DerivedSettings {
  template: string | undefined
  sources: readonly string[]
  multiline: boolean
  /** The fields it reads, named on the refill button. */
  sourceLabel: string
  /** The most characters the joined sources are cut to: the field's own limit, or a default. */
  previewCap: number
}

function derivedSettings(config: FieldInputProps["config"]): DerivedSettings {
  const template = config.options?.template
  const sources = config.options?.sources ?? []
  const multiline = config.options?.multiline === true
  const sourceLabel = template
    ? fieldNamesInComputedTemplate(template).join(", ").trim() || "template"
    : sources.length > 0 ? sources.join(", ") : "title"
  return { template, sources, multiline, sourceLabel, previewCap: config.validation?.maxLength ?? (multiline ? 2000 : 280) }
}

/** The text the field's sources make: its template filled in, or its sources joined and cut to size. */
function derivedText(settings: DerivedSettings, from: Pick<FieldInputProps, "record" | "currentLocale" | "defaultLocale">): string {
  const { record, currentLocale, defaultLocale } = from
  const getFieldText = (field: string): string =>
    (previewFromDraftField(record, field, from) || readScalarFromRecord(record, field, currentLocale, defaultLocale)).trim()
  if (settings.template) return applyComputedTemplate(settings.template, getFieldText)
  const joined = (settings.sources.length > 0 ? settings.sources : ["title"])
    .map(getFieldText)
    .filter((t) => t.length > 0)
    .join(" ")
  return truncatePreview(joined, settings.previewCap)
}

/** Text made from other fields (a summary, a preview line) until the editor types their own. */
export function DerivedTextInput(props: FieldInputProps): React.ReactElement {
  const { config, value, readOnly, className, classNames } = props
  const { Input, Textarea } = useInputParts()
  const settings = derivedSettings(config)
  const field = useDerivedField(derivedText(settings, props), props)
  const text = value === null || value === undefined ? "" : String(value)
  const declaredMax = config.validation?.maxLength
  const typed = {
    id: inputId(config),
    value: text,
    readOnly,
    required: config.required,
    maxLength: declaredMax,
    className: classNames?.control,
    ...invalidProps(props),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => { field.type(e.target.value) },
  }

  return (
    <Root className={className}>
      <div className="flex w-full items-center gap-2">
        <div className="min-w-0 flex-1">
          {settings.multiline ? <Textarea face="prose" rows={5} {...typed} /> : <Input type="text" autoComplete="off" {...typed} />}
        </div>
        {!readOnly ? <RefillButton label={`Refill preview from ${settings.sourceLabel}`} onRefill={field.refill} className={classNames?.button} /> : null}
      </div>
      {declaredMax !== undefined ? <CharCount length={text.length} max={declaredMax} className={classNames?.hint} /> : null}
    </Root>
  )
}
