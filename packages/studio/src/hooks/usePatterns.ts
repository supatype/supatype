import { createContext, useContext } from "react"
import type { BlockTypeConfig, PatternConfig } from "../config.js"
import { patternsForField } from "../lib/block-patterns.js"
import { AdminConfigContext } from "./useAdminConfig.js"

/** The model whose record is being edited, so a pattern's `"Model.field"` targets can be matched. */
export const PatternModelContext = createContext<string | null>(null)

/** Which patterns a blocks field is offered, given its name and block types; none outside an admin app. */
export type PatternsFor = (fieldName: string, blockTypes: readonly BlockTypeConfig[]) => PatternConfig[]

/**
 * Reads the project's patterns once and answers per field. The model is the one named, else the
 * one being edited (`PatternModelContext`).
 */
export function usePatternsFor(model?: string): PatternsFor {
  const patterns = useContext(AdminConfigContext)?.patterns ?? []
  const editing = useContext(PatternModelContext)
  return (fieldName, blockTypes) => patternsForField(patterns, model ?? editing, fieldName, blockTypes)
}
