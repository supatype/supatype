import type { ModelFieldDetails } from "@supatype/common/model-details"
import { durationMsOf, formatDuration } from "./duration.js"
import { formatGeoPoint, geoPointOf } from "./geo-point.js"
import { isUuid, shortUuid } from "./uuid.js"

/** What a list cell says: the words, how loudly, and the whole value when the words are short for it. */
export interface CellText {
  text: string
  tone: "default" | "muted" | "accent"
  title?: string
}

/** Longest text a cell shows before it is cut. */
const MAX_LENGTH = 100

const NO_VALUE: CellText = { text: "-", tone: "muted" }

/**
 * A stored value as a person reads it in a list cell, by the field's widget. A duration, a point
 * and a key are written the way the edit forms write them, so a cell and its form agree.
 */
export function cellText(field: ModelFieldDetails, value: unknown): CellText {
  if (value === null || value === undefined) return NO_VALUE
  const readable = readableValue(field, value)
  if (readable !== null) return { text: readable, tone: "default" }
  if (isUuid(value)) return { text: shortUuid(value), title: value, tone: "default" }
  return widgetText(field.widget, value)
}

/** A duration or a point in the words its form uses, or null for any other field or a value of the wrong shape. */
function readableValue(field: ModelFieldDetails, value: unknown): string | null {
  if (field.widget === "duration") return durationTextOf(value)
  // An engine from before the point widget called the column text; the value tells them apart.
  if (field.widget === "geopoint" || field.widget === "text") {
    const point = geoPointOf(value)
    return point === null ? null : formatGeoPoint(point)
  }
  return null
}

/** A stored duration as text; null when the value is not one. */
function durationTextOf(value: unknown): string | null {
  const ms = durationMsOf(value)
  return ms === null ? null : formatDuration(ms)
}

function widgetText(widget: ModelFieldDetails["widget"], value: unknown): CellText {
  switch (widget) {
    case "boolean":
      return { text: value ? "Yes" : "No", tone: "default" }
    case "image":
    case "file":
      if (typeof value === "object" && value !== null && "path" in value) return { text: "[Image]", tone: "accent" }
      return { text: truncate(plainText(value)), tone: "default" }
    case "publish":
      return { text: String(value), tone: "default" }
    case "date":
    case "datetime":
      return { text: new Date(String(value)).toLocaleDateString(), tone: "muted" }
    default:
      return { text: truncate(plainText(value)), tone: "default" }
  }
}

function plainText(value: unknown): string {
  if (typeof value === "string") return value
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(value)
    } catch {
      return String(value)
    }
  }
  return String(value)
}

function truncate(text: string): string {
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}...` : text
}
