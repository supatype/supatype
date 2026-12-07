import React from "react"
import type { ModelDetailsReading } from "@supatype/common/model-details"

/**
 * What the provider read from its `models` prop, or null outside a provider. Internal, and the one
 * file of the auto parts the main entry holds, so it must import nothing else of them.
 */
export const ModelDetailsContext = React.createContext<ModelDetailsReading | null>(null)
