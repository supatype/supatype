import { useMemo } from "react"
import type { ModelConfig } from "../config.js"
import { defaultFirstLocales } from "../lib/localized-field.js"
import { searchColumns } from "../lib/postgrest-search.js"
import { useLocale } from "./useLocale.js"

/**
 * What a search of a model's records matches on: a localized field by its value in each locale,
 * and no field `ilike` cannot read, which failed the whole search. Keyed by the codes: the locale
 * list can be a fresh array each render, and a fresh list would refetch the rows on every one.
 */
export function useSearchColumns(model: ModelConfig): string[] {
  const { defaultLocale, locales } = useLocale()
  const localeKey = defaultFirstLocales(defaultLocale, locales).join(",")
  return useMemo(
    () => searchColumns(model.fields, model.searchFields, localeKey.split(",")),
    [model.fields, model.searchFields, localeKey],
  )
}
