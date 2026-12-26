/**
 * A localised field's value in one language.
 *
 * A live preview message carries the form's values as Studio holds them, so a localised field
 * arrives as a locale map (`{ en: "Hello", de: "Hallo" }`), the same shape the API returns: the
 * `Accept-Language` header never flattens a row, it is only part of the read cache's key. The page
 * picks its language itself, and this is the one rule for doing so.
 *
 * The value for `locale` when it has text, else the one for `defaultLocale`, else `undefined`.
 * Empty text counts as missing, so a translation an editor started and cleared falls back to the
 * default language the way Studio shows it.
 */
export function localized<T>(
  value: Readonly<Record<string, T>> | null | undefined,
  locale: string | null,
  defaultLocale: string | null,
): T | undefined {
  if (value === null || value === undefined) return undefined
  for (const code of [locale, defaultLocale]) {
    if (code === null || !Object.hasOwn(value, code)) continue
    const candidate = value[code]
    if (candidate !== undefined && candidate !== null && candidate !== "") return candidate
  }
  return undefined
}
