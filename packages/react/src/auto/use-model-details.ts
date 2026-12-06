import React from "react"
import { readModelDetails, type ModelDetails } from "@supatype/common/model-details"
import { ModelDetailsContext } from "./model-details-context.js"

/**
 * The details of one model, by table name, from the `models` the provider was given.
 *
 * Throws with the fix in the message rather than returning nothing: a form drawn from no details
 * would be a blank screen with no cause. Outside a provider, and in a provider given no `models`,
 * the answer is the same, and it is the reader's own wording for nothing having been given.
 */
export function useModelDetails(table: string): ModelDetails {
  const reading = React.useContext(ModelDetailsContext) ?? readModelDetails(undefined)
  if (!reading.ok) throw new Error(reading.message)
  const model = reading.lookup.model(table)
  if (model === undefined) {
    throw new Error(
      `The table "${table}" is not in the model details. Run \`supatype generate\` to refresh ` +
        "supatype/generated/models.ts, and check the table name.",
    )
  }
  return model
}
