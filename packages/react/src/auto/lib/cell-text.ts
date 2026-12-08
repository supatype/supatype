import type { ModelFieldDetails, ModelFieldWidget } from "@supatype/common/model-details"
import { durationMsOf, formatDuration, formatGeoPoint, geoPointOf, isJsonObject } from "@supatype/common/record-checks"
import { optionLabel } from "./option-label.js"
import { plainTextOf } from "./rich-text-plain.js"
import { truncate } from "./truncate.js"
import { isUuid, shortUuid } from "./uuid.js"
import { yesNo } from "./yes-no.js"

/** What a list cell says: the words, how loudly, and the whole value when the words are short for it. */
export interface CellText {
  text: string
  tone: "default" | "muted" | "accent"
  title?: string
}

/** Longest text a cell shows before it is cut. */
const MAX_LENGTH = 100

const NO_VALUE: CellText = { text: "-", tone: "muted" }

const plain = (text: string): CellText => ({ text: truncate(text, MAX_LENGTH), tone: "default" })

/** A value as text: a string as it is, an object as JSON. */
function plainText(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value !== "object" || value === null) return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

/** A stored date as the reader's locale writes it, or as stored when it is not a date. */
function dateText(value: unknown, write: (date: Date) => string): CellText {
  const date = new Date(String(value))
  return { text: Number.isNaN(date.getTime()) ? String(value) : write(date), tone: "muted" }
}

/** The path a stored file or image holds, or null when the value holds none. */
function pathOf(value: unknown): string | null {
  return isJsonObject(value) && typeof value["path"] === "string" ? value["path"] : null
}

/** A stored image is marked as one. */
function imageCell(value: unknown): CellText | null {
  return pathOf(value) === null ? null : { text: "[Image]", tone: "accent" }
}

/** A stored file is named by its last path segment, with the whole path on hover. */
function fileCell(value: unknown): CellText | null {
  const path = pathOf(value)
  if (path === null) return null
  return { text: path.split("/").filter((part) => part !== "").at(-1) ?? path, tone: "accent", title: path }
}

/** How each widget reads its stored value in a list. A widget not named here reads as plain text, after the sniffs. */
const BY_WIDGET: Partial<Record<ModelFieldWidget, (value: unknown) => CellText | null>> = {
  boolean: (value) => ({ text: yesNo(Boolean(value)), tone: "default" }),
  select: (value) => (typeof value === "string" ? plain(optionLabel(value)) : null),
  image: imageCell,
  file: fileCell,
  publish: (value) => ({ text: String(value), tone: "default" }),
  date: (value) => dateText(value, (d) => d.toLocaleDateString()),
  datetime: (value) => dateText(value, (d) => d.toLocaleString()),
  richtext: (value) => plain(plainTextOf(value).replace(/\n+/g, " ")),
  duration: (value) => {
    const ms = durationMsOf(value)
    return ms === null ? null : { text: formatDuration(ms), tone: "default" }
  },
  geopoint: (value) => pointCell(value),
}

function pointCell(value: unknown): CellText | null {
  const point = geoPointOf(value)
  return point === null ? null : { text: formatGeoPoint(point), tone: "default" }
}

/**
 * What is told apart by the value, when the widget does not say. Each has the field it applies to,
 * so a guess is made only where one is needed.
 */
const SNIFFS: readonly { applies: (field: ModelFieldDetails) => boolean; read: (value: unknown) => CellText | null }[] = [
  // An engine from before the point widget called the column text; the value tells them apart.
  { applies: (field) => field.widget === "text", read: pointCell },
  // A key, such as the id a relation holds: its last characters, with the whole value on hover.
  { applies: () => true, read: (value) => (isUuid(value) ? { text: shortUuid(value), title: value, tone: "default" } : null) },
]

/**
 * A stored value as a person reads it in a list cell, by the field's widget, else by what the
 * value is. A duration, a point and a key are written the way the edit forms write them, so a cell
 * and its form agree.
 */
export function cellText(field: ModelFieldDetails, value: unknown): CellText {
  if (value === null || value === undefined) return NO_VALUE
  const byWidget = BY_WIDGET[field.widget]?.(value)
  if (byWidget !== undefined && byWidget !== null) return byWidget
  for (const sniff of SNIFFS) {
    const found = sniff.applies(field) ? sniff.read(value) : null
    if (found !== null) return found
  }
  return plain(plainText(value))
}
