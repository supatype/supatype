/**
 * The text of a value, and the three ways it is written out. Every rule here has a twin in the
 * server's `internal/emailrender`, and the shared fixtures hold the two together: which characters
 * are removed, how a number prints, what is escaped and what a link may be.
 */
import { utf8ByteLength } from "../identifier-names.js"
import { isJsonObject } from "../json.js"
import { EmailRenderError } from "./errors.js"

/** A stored picture, as an image field holds it. */
export interface PictureRef {
  bucket: string
  path: string
}
export type PictureUrl = (picture: PictureRef) => string | null

const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }
export const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)

/** Well formed text with one kind of line break and no other control characters. */
export function cleanText(value: string): string {
  return value
    .replace(/\p{Surrogate}/gu, "\uFFFD")
    .replace(/\r\n|[\r\u2028\u2029]/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, "")
}

const EDGE = " \t\n\u00a0"

/** Without the spaces and line breaks at each end. A loop: a pattern anchored at the end is quadratic. */
export function trimEdges(value: string): string {
  let start = 0
  let end = value.length
  while (start < end && EDGE.includes(value.charAt(start))) start++
  while (end > start && EDGE.includes(value.charAt(end - 1))) end--
  return value.slice(start, end)
}

export const oneLine = (value: string): string => value.replace(/[\t\n]+/g, " ")

function numberText(value: number, name: string): string {
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) {
    throw new EmailRenderError("bad_value", name)
  }
  return String(value)
}

/** The text of a string, number, boolean, null or missing value. Anything else is refused. */
export function valueText(value: unknown, name: string, maxBytes: number): string {
  if (value === undefined || value === null) return ""
  if (typeof value === "number") return numberText(value, name)
  if (typeof value === "bigint" || typeof value === "boolean") return String(value)
  if (typeof value !== "string") throw new EmailRenderError("bad_value", name)
  if (utf8ByteLength(value) > maxBytes) throw new EmailRenderError("too_large", name)
  return cleanText(value)
}

export function pictureAddress(value: unknown, pictureUrl: PictureUrl): string | null {
  if (!isJsonObject(value)) return null
  const { bucket, path } = value
  if (typeof bucket !== "string" || typeof path !== "string" || path === "") return null
  const url = pictureUrl({ bucket: cleanText(bucket), path: cleanText(path) })
  return url !== null && /^[Hh][Tt][Tt][Pp][Ss]?:\/\/[^\u0000-\u0020"<>\\]+$/.test(url) ? url : null
}

/** A merge tag, or anything else written between double braces. */
export const MERGE_TAG = /\{\{[^{}]*\}\}/g
export const tagName = (tag: string): string => trimEdges(tag.slice(2, -2))

const LINK_REFUSED = /[\u0000-\u0020\u007F-\u00a0"<>\\`]/

/**
 * The link as typed, or null where it may not be used. It must be a web or mail address before
 * anything is filled in, and the fixed part must name the destination: a merge tag may only follow
 * the host and a `/`, `?` or `#`, or for mail the `?` after the address. So a record fills part of
 * an address and never chooses where it goes.
 */
export function linkAddress(value: string): string | null {
  const link = trimEdges(value)
  if (LINK_REFUSED.test(link)) return null
  const web = /^[Hh][Tt][Tt][Pp][Ss]?:\/\//.exec(link)
  if (web !== null) {
    const [host = ""] = link.slice(web[0].length).split(/[/?#]/, 1)
    return host !== "" && !/[{}]/.test(host) ? link : null
  }
  if (!/^[Mm][Aa][Ii][Ll][Tt][Oo]:/.test(link)) return null
  const [address = ""] = link.slice("mailto:".length).split("?", 1)
  // An address is required: `mailto:?to={{email}}` would let a record name who is written to.
  return address !== "" && !/[{}]/.test(address) ? link : null
}

/** Percent encoding of a value that goes inside an address, as `encodeURIComponent` does it. */
export const encodePart = (value: string): string => encodeURIComponent(value)
