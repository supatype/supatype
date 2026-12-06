"use client"

import React from "react"
import type { AnyClient, SupatypeClient, AnyDatabase, AugmentedDatabase } from "@supatype/client"
import { isClientFor } from "@supatype/client/bindings"
import { readModelDetails, type ModelDetailsDocument, type UnrecognisedModelDetailsDocument } from "@supatype/common/model-details"
import { ModelDetailsContext } from "./auto/model-details-context.js"

/** Typed at `AnyClient`, narrowed on read. See `AnyClient` for why it is neither generic nor `any`. */
export const SupatypeContext = React.createContext<AnyClient | null>(null)

export interface SupatypeProviderProps {
  client: AnyClient
  /**
   * What your models look like to the app, for the ready-made forms and tables: import `models`
   * from the file `supatype generate` writes and pass it here, once, near the root.
   *
   *     import { models } from "./supatype/generated/models"
   *     <SupatypeProvider client={client} models={models}>
   *
   * Optional: an app that does not use those parts leaves it out and bundles nothing extra. The
   * document is read once per value passed, so keep it a module-level import rather than a literal
   * written in the render.
   */
  models?: ModelDetailsDocument | UnrecognisedModelDetailsDocument | undefined
  children: React.ReactNode
}

/**
 * Wrap your application with SupatypeProvider to make the client available
 * via all Supatype hooks.
 *
 * @example
 * ```tsx
 * const client = createClient({ url: '...', anonKey: '...' })
 *
 * function App() {
 *   return (
 *     <SupatypeProvider client={client}>
 *       <YourApp />
 *     </SupatypeProvider>
 *   )
 * }
 * ```
 */
export function SupatypeProvider({ client, models, children }: SupatypeProviderProps): React.ReactElement {
  const details = React.useMemo(() => readModelDetails(models), [models])
  return React.createElement(
    SupatypeContext.Provider,
    { value: client },
    React.createElement(ModelDetailsContext.Provider, { value: details }, children),
  )
}

/**
 * Access the Supatype client directly. Most callers should use the
 * higher-level hooks (useAuth, useQuery, useMutation) instead.
 */
export function useSupatype<TDatabase extends AnyDatabase = AugmentedDatabase>(): SupatypeClient<TDatabase> {
  const client = React.useContext(SupatypeContext)
  if (client === null || !isClientFor<TDatabase>(client)) {
    throw new Error("useSupatype must be used inside a <SupatypeProvider>")
  }
  return client
}
