/**
 * Response headers for serving stored object bytes. Active content types (HTML, SVG, XML, script,
 * CSS) can run on this service's origin if rendered inline, so they download as attachments with a
 * sandboxed CSP. Every object response also carries nosniff so the browser cannot guess a safe type
 * into an active one.
 */

const SCRIPT_TYPES = new Set([
  "application/javascript",
  "text/javascript",
  "application/ecmascript",
  "text/ecmascript",
  "application/x-javascript",
  "text/jscript",
  "text/livescript",
  "application/x-ecmascript",
])

/** The lowercased type without parameters, as browsers compare it. */
function essenceOf(contentType: string): string {
  return contentType.split(";")[0]!.trim().toLowerCase()
}

/** Whether a browser could execute `contentType` as an active document, style or script. */
export function isActiveContentType(contentType: string): boolean {
  const essence = essenceOf(contentType)
  if (essence === "text/html" || essence === "text/css" || essence === "image/svg+xml") return true
  if (essence === "application/xml" || essence === "text/xml" || essence === "text/xsl") return true
  if (essence.endsWith("+xml")) return true
  return SCRIPT_TYPES.has(essence)
}

/** The name after the last slash, used in Content-Disposition. */
function fileNameOf(objectPath: string): string {
  const slash = objectPath.lastIndexOf("/")
  return slash === -1 ? objectPath : objectPath.slice(slash + 1)
}

/** ASCII fallback with no quotes, backslashes, semicolons or control characters. */
function asciiFallback(name: string): string {
  const safe = name.replace(/[^\x20-\x7E]/g, "_").replace(/["\\;]/g, "_")
  return safe.length > 0 ? safe : "download"
}

/** RFC 5987 encoded filename that cannot carry a control character into the header value. */
function encodedFileName(name: string): string {
  return encodeURIComponent(name).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

/** Attachment Content-Disposition for an object name, safe against response header injection. */
export function attachmentDisposition(objectPath: string): string {
  const name = fileNameOf(objectPath)
  return `attachment; filename="${asciiFallback(name)}"; filename*=UTF-8''${encodedFileName(name)}`
}

/** Headers for serving stored object bytes, choosing attachment and CSP for active content. */
export function objectDownloadHeaders(download: {
  contentType: string
  length: number
  cacheControl: string
  objectPath: string
}): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": download.contentType,
    "Content-Length": String(download.length),
    "Cache-Control": download.cacheControl,
    "X-Content-Type-Options": "nosniff",
  }
  if (isActiveContentType(download.contentType)) {
    headers["Content-Disposition"] = attachmentDisposition(download.objectPath)
    headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
  }
  return headers
}
