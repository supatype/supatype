import React, { useLayoutEffect, useRef, useState } from "react"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { getLocalizedEditValue, getLocalizedFieldValue, getLocalizedFallbackPlaceholder } from "../lib/localized-field.js"
import { widgetFor } from "../lib/widget-input.js"
import { WithheldValue } from "../components/WithheldValue.js"
import { IconImage } from "../components/icons.js"
import { Button, Input, Textarea } from "../components/ui.js"
import { cn } from "../lib/utils.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { BlocksWidget } from "./BlocksWidget.js"
import { BucketPickerModal, ImageControls, localeImageRefs, useStoragePreview } from "./ImageWidget.js"
import { RichTextWidget } from "./RichTextWidget.js"
import { normalizeDerivedPreviewFieldConfig, type WidgetProps } from "./FieldWidget.js"
import { buttonValueSummary } from "./ButtonWidget.js"
import { stringOption } from "./field-options.js"
import type { BlockShape } from "./BlockFieldList.js"
import { SHORT_TEXT } from "./block-in-place.js"

/** The editing language, and whether the block can be edited at all. */
export type BodyContext = Pick<WidgetProps, "readOnly" | "currentLocale" | "defaultLocale" | "variant">

/**
 * What BlockBody draws one block from: the block type that says which fields it has, and the block
 * holding their values.
 */
export interface BodySource {
  blockType: BlockTypeConfig
  block: BlockShape
}

/** One field of the block as its row draws it: the value in the editing language and how to change it. */
interface FieldView {
  config: FieldConfig
  /** The stored value, with every language of a localised field. */
  raw: unknown
  value: unknown
  /** The default language's text, shown while this language has none. */
  fallback: string | undefined
  context: Required<BodyContext>
  onValue: (value: unknown) => void
}

/** Text that grows with its content, with no box around it, so a block reads as its page does. */
const BARE = "rounded-none border-transparent bg-transparent px-0 py-0.5 focus:border-transparent focus:ring-0"
const HEADING = "text-2xl font-semibold leading-tight tracking-tight"
const BODY_TEXT = "text-[0.95rem] leading-relaxed"
/** The type scale of a page, for a block in Galley's document: large headings and body text that reads at length. */
const DOCUMENT_HEADING = "text-4xl font-bold leading-[1.15] tracking-tight"
const DOCUMENT_BODY_TEXT = "text-lg leading-[1.75]"

/** The classes of a block's heading and of its running text, on the page's scale in a document. */
function looks(view: FieldView): { heading: string; body: string } {
  return view.context.variant === "document" ? { heading: DOCUMENT_HEADING, body: DOCUMENT_BODY_TEXT } : { heading: HEADING, body: BODY_TEXT }
}

/** The widgets whose text runs over lines: a short line after one of these is a byline or a caption. */
const LONG_TEXT = new Set<string>(["textarea", "richtext"])

/**
 * The field that reads as the block's heading: its preview title, else its first plain text field,
 * unless long text comes before it, as a quote comes before its author.
 */
function headingFieldOf(blockType: BlockTypeConfig): string | undefined {
  const named = blockType.fields.find((f) => f.name === blockType.preview?.title && SHORT_TEXT.has(f.widget))
  const first = blockType.fields.find((f) => f.widget === "text" || LONG_TEXT.has(f.widget))
  return named?.name ?? (first?.widget === "text" ? first.name : undefined)
}

/** How one line of a block's text reads: its title, a name or caption under long text, or running text. */
type LineRole = "heading" | "byline" | "body"

function lineRole(blockType: BlockTypeConfig, config: FieldConfig): LineRole {
  if (config.name === headingFieldOf(blockType)) return "heading"
  const above = blockType.fields.slice(0, blockType.fields.findIndex((f) => f.name === config.name))
  return config.widget === "text" && above.some((f) => LONG_TEXT.has(f.widget)) ? "byline" : "body"
}

/** The classes a line of text takes for its role. */
function lineLook(view: FieldView, role: LineRole): string {
  if (role === "byline") return "text-sm text-muted-foreground"
  return role === "heading" ? looks(view).heading : looks(view).body
}

function viewOf(config: FieldConfig, body: { source: BodySource; context: Required<BodyContext>; onField: BlockBodyProps["onField"] }): FieldView {
  const { source, context, onField } = body
  const raw = source.block.data[config.name]
  const { currentLocale, defaultLocale } = context
  const fallback = getLocalizedFallbackPlaceholder(raw, config.localized, currentLocale, defaultLocale)
  return {
    config,
    raw,
    value: getLocalizedEditValue(raw, config.localized, currentLocale),
    fallback,
    context,
    onValue: (value) => { onField(config.name, value) },
  }
}

/** The view as the props of the field widgets, for a field that is drawn by its own widget. */
function widgetProps(view: FieldView): WidgetProps {
  const { currentLocale, defaultLocale, readOnly } = view.context
  return { config: view.config, value: view.value, onChange: view.onValue, readOnly, currentLocale, defaultLocale, variant: view.context.variant, localePlaceholder: view.fallback }
}

/** One line of text in place: a heading for the block's title field, a byline or running text for the rest. */
function TextLine({ view, role }: { view: FieldView; role: LineRole }): React.ReactElement | null {
  const text = typeof view.value === "string" ? view.value : ""
  const look = lineLook(view, role)
  if (view.context.readOnly) return text === "" ? null : <p className={cn(look, "break-words")}>{text}</p>
  return (
    <Input
      className={cn(BARE, look)}
      value={text}
      placeholder={view.fallback ?? view.config.label}
      aria-label={view.config.label}
      onChange={(e) => { view.onValue(e.target.value || null) }}
    />
  )
}

/** Long text in place, as tall as its words. */
function TextArea({ view }: { view: FieldView }): React.ReactElement | null {
  const ref = useRef<HTMLTextAreaElement>(null)
  const text = typeof view.value === "string" ? view.value : ""
  useLayoutEffect(() => {
    const box = ref.current
    if (box === null) return
    box.style.height = "auto"
    if (box.scrollHeight > 0) box.style.height = `${box.scrollHeight}px`
  }, [text])
  const body = looks(view).body
  if (view.context.readOnly) return text === "" ? null : <p className={cn(body, "whitespace-pre-wrap break-words")}>{text}</p>
  return (
    <Textarea
      ref={ref}
      face="prose"
      rows={1}
      className={cn(BARE, body, "resize-none overflow-hidden")}
      value={text}
      placeholder={view.fallback ?? view.config.label}
      aria-label={view.config.label}
      onChange={(e) => { view.onValue(e.target.value || null) }}
    />
  )
}

/** A picture as the block shows it: faded when it is the default language's. */
interface Shown {
  url: string
  alt: string
  faded: boolean
}

/** The picture, large, with whatever is laid over it. */
function Picture({ shown, children }: { shown: Shown; children?: React.ReactNode }): React.ReactElement {
  return (
    <div className="group relative w-fit max-w-full">
      <img src={shown.url} alt={shown.alt} className={cn("max-h-96 max-w-full rounded-md object-cover", shown.faded && "opacity-60")} />
      {children}
    </div>
  )
}

/** Over the picture's corner, shown on hover and while anything in the frame has focus. */
function ImageToolbar({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div role="toolbar" aria-label={`${label} tools`} className="absolute right-2 top-2 flex gap-1 rounded-md border border-border bg-card p-1 opacity-0 shadow-sm transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
      {children}
    </div>
  )
}

/** The image itself, large, with Replace and Remove; with none, a placeholder that opens the bucket picker. */
function ImageField({ view }: { view: FieldView }): React.ReactElement | null {
  const [picking, setPicking] = useState(false)
  const bucket = stringOption(view.config, "bucket") ?? "images"
  const { currentLocale, defaultLocale, readOnly } = view.context
  const { own, fallback } = localeImageRefs({ value: view.raw, localized: view.config.localized, currentLocale, defaultLocale }, bucket)
  const url = useStoragePreview(useAdminClient(), own ?? fallback)
  const shown = url === null ? null : { url, alt: view.config.label, faded: !own }
  if (readOnly) return shown === null ? null : <Picture shown={shown} />
  const pick = (): void => { setPicking(true) }
  return (
    <>
      {shown === null ? (
        <Button type="button" className="h-24 w-full flex-col justify-center border-dashed text-muted-foreground" onClick={pick}>
          <IconImage size={20} />
          Add image
        </Button>
      ) : (
        <Picture shown={shown}>
          <ImageToolbar label={view.config.label}>
            <ImageControls onReplace={pick} onRemove={own ? () => { view.onValue(null) } : undefined} />
          </ImageToolbar>
        </Picture>
      )}
      {picking && <BucketPickerModal bucket={bucket} onSelect={(picked) => { view.onValue(picked); setPicking(false) }} onClose={() => { setPicking(false) }} />}
    </>
  )
}

/** A value as a short line of text; an empty one reads "Not set", and an object is summed up, never printed as JSON. */
function plainValue(value: unknown, kind: string): string {
  if (value === null || value === undefined || value === "") return "Not set"
  if (kind === "button") return buttonValueSummary(value)
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (typeof value === "string" || typeof value === "number") return String(value)
  if (Array.isArray(value)) return value.length === 1 ? "1 item" : `${value.length} items`
  return "Set"
}

/** A field that is not edited in place: its label and its value on one compact line. */
function ValueRow({ view }: { view: FieldView }): React.ReactElement {
  const { currentLocale, defaultLocale } = view.context
  const shown = getLocalizedFieldValue(view.raw, view.config.localized, currentLocale, defaultLocale)
  return (
    <div data-block-value className="flex items-baseline gap-2 text-xs">
      <span className="shrink-0 text-muted-foreground">{view.config.label}</span>
      <span className="min-w-0 truncate text-foreground">{plainValue(shown, widgetFor(view.config, shown))}</span>
    </div>
  )
}

/** One field, drawn by what kind of value it holds. */
function BodyField({ view, role }: { view: FieldView; role: LineRole }): React.ReactElement | null {
  const { config } = view
  if (config.withheld === true || config.withheld === "unknown") return <WithheldValue access={config.withheld === "unknown" ? "unknown" : "hidden"} />
  const kind = widgetFor(config, view.value)
  if (SHORT_TEXT.has(kind)) return <TextLine view={view} role={role} />
  if (kind === "textarea") return <TextArea view={view} />
  if (kind === "richtext") return <RichTextWidget {...widgetProps(view)} />
  if (kind === "image") return <ImageField view={view} />
  if (kind === "blocks") return <BlocksWidget {...widgetProps(view)} />
  return <ValueRow view={view} />
}

export interface BlockBodyProps {
  /** The block and the type that says which fields it has. */
  source: BodySource
  /** The language being edited and whether the block can be changed. */
  field: BodyContext
  /** Hears a field's name and its new value in the editing language; write it back with `blockWithField`. */
  onField: (fieldName: string, value: unknown) => void
}

/**
 * One block as it will read, from its field types, edited in place: the title as a heading, text as
 * text, rich text as the editor, an image as the image, a nested list as a nested list. Anything
 * else is a compact line of label and value, edited in the sidebar. Whoever draws it provides the
 * BlockDepthContext of the list the block is in, as BlockFields does, so a nested list knows its level.
 */
export function BlockBody({ source, field, onField }: BlockBodyProps): React.ReactElement {
  const context = { readOnly: field.readOnly, currentLocale: field.currentLocale ?? "en", defaultLocale: field.defaultLocale ?? "en", variant: field.variant ?? "default" }
  if (source.blockType.fields.length === 0) return <p className="text-sm text-muted-foreground">{source.blockType.label}</p>
  return (
    <div data-block-body className={cn("flex flex-col", context.variant === "document" ? "gap-4" : "gap-2")}>
      {source.blockType.fields.map((raw) => {
        const config = normalizeDerivedPreviewFieldConfig(raw)
        return <BodyField key={`${config.name}-${context.currentLocale}`} view={viewOf(config, { source, context, onField })} role={lineRole(source.blockType, config)} />
      })}
    </div>
  )
}
