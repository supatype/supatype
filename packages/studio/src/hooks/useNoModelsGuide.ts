import { createContext, useContext } from "react"
import type React from "react"
import type { NoModelsGuideProps } from "../types.js"

/**
 * The host's guide for a zero-model Studio (see StudioExtension.noModelsGuide). Null when the host
 * supplied none, so views fall back to Studio's own text.
 */
export const NoModelsGuideContext = createContext<React.ComponentType<NoModelsGuideProps> | null>(null)

export function useNoModelsGuide(): React.ComponentType<NoModelsGuideProps> | null {
  return useContext(NoModelsGuideContext)
}
