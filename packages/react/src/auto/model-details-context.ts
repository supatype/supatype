import React from "react"
import type { ModelDetailsReading } from "@supatype/common/model-details"

/**
 * What the provider read from its `models` prop, or null outside a provider. Internal: the public
 * entry for the auto parts does not exist yet, so nothing here is exported from the package.
 */
export const ModelDetailsContext = React.createContext<ModelDetailsReading | null>(null)
