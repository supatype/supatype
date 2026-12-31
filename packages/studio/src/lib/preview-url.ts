import type { LivePreviewConfig, LivePreviewLocalePrefix } from "../config.js"
import { isJsonObject } from "./json.js"

/** What the address depends on besides the config and the record: where Studio is, and the language. */
export interface PreviewContext {
  /** Where Studio is served from; a path address resolves against it. */
  origin?: string | undefined
  /** The language being edited. With it, `{locale}` is filled and a localised field is read in it. */
  locale?: string | undefined
  /** The language a missing translation falls back to. */
  defaultLocale?: string | undefined
  /** The site's prefix rule for `{locale}`; `"always"` when absent. */
  localePrefix?: LivePreviewLocalePrefix | undefined
}

/**
 * Where this record is rendered, given the project's preview configuration and where Studio itself
 * is served from.
 *
 * `urlPattern` names fields in braces (`/blog/{slug}`) and they come from the values in hand, so a
 * record being edited previews at the address its *current* slug implies rather than the one it had
 * when it loaded. Falls back to the bare `url` when no pattern is stated, which is the right answer
 * for a single-page preview.
 *
 * # Why a path is enough
 *
 * With `app.mode` set to `static` or `proxy`, the deployment serves the project's own app at `/` on
 * the same origin as the API, so the origin is something Studio was handed rather than something a
 * project should have to state. Writing it out again is retyping what we already know, and it goes
 * stale the moment the deployment moves.
 *
 * So a pattern may be a path, resolved here against the origin Studio is actually loaded against.
 * An absolute URL still wins, which is what `app.mode: "none"` needs: the app is somewhere else
 * entirely and no deployment fact can say where.
 *
 * Resolved at render rather than baked in at push, deliberately. The origin a project pushes from
 * is not necessarily the origin Studio is later served from, and a value written into
 * `admin-config.json` would be wrong for whichever of the two came second.
 *
 * Shared by the two things that need it and would otherwise each grow their own: the live preview
 * iframe, which shows unsaved keystrokes, and a shared preview link, which shows a saved draft to
 * someone with no account. Two different mechanisms answering two different questions, but the same
 * address.
 *
 * # Language
 *
 * `{locale}` is the language being edited, written by the site's prefix rule (see
 * {@link localePrefixText}); it wins over a field of the same name. A field that is localised is
 * read in that language and falls back to the default one, because the form holds it as a locale
 * map and stringifying the map reads `[object Object]`.
 *
 * Returns an empty string when the project has said nothing at all, which is what the share control
 * reads as "not configured" and answers by naming the setting.
 */
export function previewUrlFor(
  config: LivePreviewConfig,
  values: Record<string, unknown>,
  context: PreviewContext = {},
): string {
  const pattern = [config.urlPattern, config.url].find((v) => v !== undefined && v !== "")
  if (pattern === undefined) return ""

  const filled = fillPlaceholders(withoutEmptyPrefix(pattern, context), values, context)
  const target = filled === "" ? "/" : filled
  if (!safeAddress(target)) return ""
  const address = resolveAgainst(target, context.origin)
  return safeAddress(address) ? address : ""
}

/** What `{locale}` is written as: the code, nothing for the default language, or the site's own text. */
export function localePrefixText(locale: string, defaultLocale: string | undefined, rule?: LivePreviewLocalePrefix): string {
  if (rule === undefined || rule === "always") return locale
  if (rule === "as-needed") return locale === defaultLocale ? "" : locale
  return Object.hasOwn(rule, locale) ? (rule[locale] ?? locale) : locale
}

/** The prefix `{locale}` stands for, or undefined when no language is known. */
function currentPrefix(context: PreviewContext): string | undefined {
  if (context.locale === undefined) return undefined
  return localePrefixText(context.locale, context.defaultLocale, context.localePrefix)
}

/**
 * A pattern with the slash before an empty `{locale}` removed, so `/{locale}/blog` is `/blog` and
 * never `//blog`, which a browser reads as another host.
 */
function withoutEmptyPrefix(pattern: string, context: PreviewContext): string {
  return currentPrefix(context) === "" ? pattern.replace(/\/\{locale\}(?=[/?#]|$)/g, "") : pattern
}

function fillPlaceholders(pattern: string, values: Record<string, unknown>, context: PreviewContext): string {
  const prefix = currentPrefix(context)
  return pattern.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (name === "locale" && prefix !== undefined) return prefix.split("/").map(encodeURIComponent).join("/")
    return encodeURIComponent(textOf(values[name], context))
  })
}

/** A value as address text. A locale map reads in the current language, then the default one. */
function textOf(value: unknown, context: PreviewContext): string {
  if (!isJsonObject(value)) return String(value ?? "")
  for (const code of [context.locale, context.defaultLocale]) {
    const text = code === undefined ? undefined : value[code]
    if ((typeof text === "string" && text !== "") || typeof text === "number") return String(text)
  }
  return ""
}

/** True for a path, a protocol-relative address, or an http(s) URL; never a script or data scheme. */
function safeAddress(address: string): boolean {
  const start = address.replace(/^[\s\u0000-\u001f]+/, "")
  if (start.startsWith("//")) return true
  if (!/^[a-z][a-z0-9+.-]*:/i.test(start)) return true
  return /^https?:\/\//i.test(start)
}

function resolveAgainst(address: string, origin?: string | undefined): string {
  if (origin === undefined || origin === "") return address
  // An address that names its own origin is used as given. The optional scheme covers the
  // protocol-relative form, `//example.com/x`, which already names a host.
  //
  // Kept deliberately in step with `namesAnOrigin` in the CLI's preview-config-check.ts: that one
  // decides which addresses a push refuses, this one decides what those addresses render as, and a
  // disagreement between them passes both test suites while breaking the link.
  if (/^([a-z][a-z0-9+.-]*:)?\/\//i.test(address)) return address
  return `${origin.replace(/\/+$/, "")}/${address.replace(/^\/+/, "")}`
}
