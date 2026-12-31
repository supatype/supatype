import { createContext, useContext } from "react"
import type { StudioAssistant } from "../types.js"

/** The host's assistant (`StudioExtension.assistant`), or undefined when it gives none. */
export const StudioAssistantContext = createContext<StudioAssistant | undefined>(undefined)

export function useStudioAssistant(): StudioAssistant | undefined {
  return useContext(StudioAssistantContext)
}
