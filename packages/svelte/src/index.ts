// @supatype/svelte: Svelte stores for Supatype

export { setSupatypeClient, getSupatypeClient } from "./context.js"

export { createQuery } from "./createQuery.js"
export type { QueryOptions, QueryStore } from "./createQuery.js"

export { createMutation } from "./createMutation.js"
export type { MutationStore, MutationOperation, MutationOptions } from "./createMutation.js"

export { createAuth } from "./createAuth.js"
export type { AuthStore } from "./createAuth.js"

// The components are `.svelte` files, so they are not exported here: a plain Node import of this index
// must work without a Svelte plugin. Import them from `@supatype/svelte/connected-apps` and
// `@supatype/svelte/mcp-consent`.
export type { ConnectedAppsApi, ConnectedAppsProps } from "./connected-apps-types.js"

// The component is a `.svelte` file, so it is not exported here: a plain Node import of this index
// must work without a Svelte plugin. Import it from `@supatype/svelte/mcp-consent`.
export type { McpConsentAuth, McpConsentOptions, McpConsentProps, McpConsentRequest } from "./mcp-consent-types.js"

export { createSubscription } from "./createSubscription.js"
export type { SubscriptionOptions, SubscriptionStore } from "./createSubscription.js"

export { createFunction } from "./createFunction.js"
export type { FunctionStore } from "./createFunction.js"

export { createChannel } from "./createChannel.js"
export type { ChannelStore } from "./createChannel.js"

export { createRealtimeConnection } from "./createRealtimeConnection.js"
export type { RealtimeConnectionStore } from "./createRealtimeConnection.js"
