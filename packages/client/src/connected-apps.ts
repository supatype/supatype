import { UNREADABLE_RESPONSE, type CreatedMcpKey, type McpKey, type McpKeysApi, type McpScope, type OAuthApi, type OAuthGrant } from "./auth-oauth.js"
import type { SupatypeError } from "./errors.js"
import { clientIdentity, describeScopes } from "./mcp-consent.js"
import { reportThrown } from "./thrown-error.js"

/**
 * What every `ConnectedApps` screen shares: the words, how a grant is named, how a date is shown and
 * which access a new key can be given. A binding owns only how the lists are held and drawn, so the
 * text cannot drift between frameworks.
 */

/** Every sentence the screen says that is not about one app or key. */
export const CONNECTED_APPS_TEXT = {
  appsTitle: "Connected apps",
  appsIntro: "Apps you have let read or change your data. Revoke one to cut it off; it must be approved again to come back.",
  appsEmpty: "No apps are connected to your account.",
  appsLoading: "Loading connected apps...",
  appsLoadFailed: "Could not load your connected apps.",
  appsRevokeFailed: "Could not revoke that app. Try again.",
  keysTitle: "API keys",
  keysIntro: "Keys let a script or an agent without a browser act as you, with the access you choose. Revoke a key to stop it working.",
  keysEmpty: "You have no API keys.",
  keysLoading: "Loading API keys...",
  keysLoadFailed: "Could not load your API keys.",
  keysRevokeFailed: "Could not revoke that key. Try again.",
  keysCreateFailed: "Could not create the key. Try again.",
  nameLabel: "Key name",
  namePlaceholder: "For example: nightly export",
  nameRequired: "Give the key a name.",
  accessLabel: "Access",
  createKey: "Create key",
  creating: "Creating...",
  newKeyTitle: "Your new key",
  newKeyWarning: "Copy it now. You will not see this key again.",
  newKeyLabel: "New API key",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Could not copy. Select the key and copy it yourself.",
  done: "I have copied it",
  revoke: "Revoke",
  revoking: "Revoking...",
  tryAgain: "Try again",
  columnApp: "App",
  columnName: "Name",
  columnAccess: "Access",
  columnGranted: "Approved",
  columnCreated: "Created",
  columnLastUsed: "Last used",
  neverUsed: "Never",
  unknownApp: "An application",
} as const

/** The access a new key can be given, as the choices a person sees. Changing implies reading. */
export const KEY_ACCESS_CHOICES: ReadonlyArray<{ label: string; scopes: McpScope[] }> = [
  { label: describeScopes(["mcp:read"]).join(", "), scopes: ["mcp:read"] },
  { label: describeScopes(["mcp:write"]).join(", "), scopes: ["mcp:read", "mcp:write"] },
]

/** What to call an approved app: its name, else the host it is identified by, else a plain noun. */
export function grantTitle(grant: OAuthGrant): string {
  if (grant.client.name !== "") return grant.client.name
  return clientIdentity(grant.client).host ?? CONNECTED_APPS_TEXT.unknownApp
}

/** A timestamp as a calendar date (UTC), or the text back when it is not a date. Empty stays empty. */
export function shortDate(iso: string): string {
  const when = new Date(iso)
  return Number.isNaN(when.getTime()) ? iso : when.toISOString().slice(0, 10)
}

/** Why a call failed, in words for the person at the screen. `fallback` says what was being done. */
export function connectedAppsFailure(error: SupatypeError, fallback: string): string {
  const { status } = error
  if (status === 401 || status === 403) return "Your sign-in is not valid. Sign in again to continue."
  if (error.code === UNREADABLE_RESPONSE) return "The auth server sent an answer this page could not read. Try again."
  if (status === undefined) return "Could not reach the auth server. Check your connection and try again."
  return fallback
}

/** One list on the screen: loading, why it could not load, or its entries. */
export type ListState<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; items: T[] }

/** Whether the new key's secret reached the clipboard. */
export type CopyState = "idle" | "copied" | "failed"

/** Everything a `ConnectedApps` screen draws. A new object each time anything changes. */
export interface ConnectedAppsView {
  grants: ListState<OAuthGrant>
  keys: ListState<McpKey>
  /** Why the last app revoke failed, if it did. */
  grantError: string | null
  /** Why the last key revoke failed, if it did. */
  keyError: string | null
  /** Client ids whose revoke is in flight. */
  revokingGrants: readonly string[]
  /** Key ids whose revoke is in flight. */
  revokingKeys: readonly string[]
  /** Why the key could not be made, if it could not. */
  createError: string | null
  creating: boolean
  /** The key just made, its secret included, until the person says they have copied it. */
  created: CreatedMcpKey | null
  copy: CopyState
}

/** The two parts of `client.auth` this screen reads and writes. */
export interface ConnectedAppsApi {
  oauth: OAuthApi
  mcpKeys: McpKeysApi
}

export type ConnectedAppsList = "grants" | "keys"

export interface ConnectedAppsController {
  view(): ConnectedAppsView
  /** `listener` runs after every change to the view. Returns how to stop listening. */
  subscribe(listener: () => void): () => void
  /** Load both lists. A list that failed is loaded again by `reload`. */
  load(): void
  reload(list: ConnectedAppsList): void
  revokeGrant(clientId: string): Promise<void>
  revokeKey(id: string): Promise<void>
  /** Make a key. `choice` indexes `KEY_ACCESS_CHOICES`. Answers whether it was made. */
  createKey(name: string, choice: number): Promise<boolean>
  /** The person has the secret; stop showing it. */
  dismissCreated(): void
  copyCreated(): Promise<void>
  /** Stop: calls still in flight are ignored when they land. */
  dispose(): void
}

type Called<T> = Promise<{ data: T; error: null } | { data: null; error: SupatypeError }>

const WHERE = "ConnectedApps"

const LOAD_FAILED: Record<ConnectedAppsList, string> = {
  grants: CONNECTED_APPS_TEXT.appsLoadFailed,
  keys: CONNECTED_APPS_TEXT.keysLoadFailed,
}

/** Put a key's secret in the clipboard. Resolves to whether it got there. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** Run a revoke. Answers why it failed, or null when it worked. */
async function revokeFailure(call: () => Called<null>, failed: string): Promise<string | null> {
  try {
    const { error } = await call()
    return error === null ? null : connectedAppsFailure(error, failed)
  } catch (thrown) {
    reportThrown(WHERE, thrown)
    return failed
  }
}

function dropFrom<T>(state: ListState<T>, drop: (item: T) => boolean): ListState<T> {
  return state.kind === "ready" ? { kind: "ready", items: state.items.filter((item) => !drop(item)) } : state
}

const without = (ids: readonly string[], id: string): string[] => ids.filter((x) => x !== id)

/**
 * The state and calls behind every framework's `ConnectedApps`: both lists, revoke on each, and
 * making a key. A binding subscribes and draws `view()`; it holds nothing of its own, so the screens
 * cannot disagree about what a failure or a revoke does.
 */
export function createConnectedAppsController(api: ConnectedAppsApi): ConnectedAppsController {
  const listeners = new Set<() => void>()
  let live = true
  let current: ConnectedAppsView = {
    grants: { kind: "loading" },
    keys: { kind: "loading" },
    grantError: null,
    keyError: null,
    revokingGrants: [],
    revokingKeys: [],
    createError: null,
    creating: false,
    created: null,
    copy: "idle",
  }
  // A reload supersedes the load before it, so a slow first answer cannot overwrite a newer one.
  const loads: Record<ConnectedAppsList, number> = { grants: 0, keys: 0 }

  const change = (patch: Partial<ConnectedAppsView>): void => {
    if (!live) return
    current = { ...current, ...patch }
    for (const listener of [...listeners]) listener()
  }

  async function loadList<T>(list: ConnectedAppsList, call: () => Called<T[]>): Promise<ListState<T>> {
    try {
      const { data, error } = await call()
      return error === null ? { kind: "ready", items: data } : { kind: "failed", message: connectedAppsFailure(error, LOAD_FAILED[list]) }
    } catch (thrown) {
      reportThrown(WHERE, thrown)
      return { kind: "failed", message: LOAD_FAILED[list] }
    }
  }

  async function loadGrants(): Promise<void> {
    const mine = ++loads.grants
    change({ grants: { kind: "loading" } })
    const grants = await loadList("grants", () => api.oauth.listGrants())
    if (mine === loads.grants) change({ grants })
  }

  async function loadKeys(): Promise<void> {
    const mine = ++loads.keys
    change({ keys: { kind: "loading" } })
    const keys = await loadList("keys", () => api.mcpKeys.list())
    if (mine === loads.keys) change({ keys })
  }

  return {
    view: () => current,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    load() {
      void loadGrants()
      void loadKeys()
    },
    reload(list) {
      void (list === "grants" ? loadGrants() : loadKeys())
    },
    async revokeGrant(clientId) {
      change({ grantError: null, revokingGrants: [...current.revokingGrants, clientId] })
      const problem = await revokeFailure(() => api.oauth.revokeGrant(clientId), CONNECTED_APPS_TEXT.appsRevokeFailed)
      change({
        revokingGrants: without(current.revokingGrants, clientId),
        grantError: problem,
        ...(problem === null && { grants: dropFrom(current.grants, (g) => g.client.id === clientId) }),
      })
    },
    async revokeKey(id) {
      change({ keyError: null, revokingKeys: [...current.revokingKeys, id] })
      const problem = await revokeFailure(() => api.mcpKeys.revoke(id), CONNECTED_APPS_TEXT.keysRevokeFailed)
      change({
        revokingKeys: without(current.revokingKeys, id),
        keyError: problem,
        ...(problem === null && { keys: dropFrom(current.keys, (k) => k.id === id) }),
      })
    },
    async createKey(name, choice) {
      const trimmed = name.trim()
      if (trimmed === "") {
        change({ createError: CONNECTED_APPS_TEXT.nameRequired })
        return false
      }
      change({ createError: null, creating: true })
      try {
        const { data, error } = await api.mcpKeys.create({ name: trimmed, scopes: KEY_ACCESS_CHOICES[choice]?.scopes ?? ["mcp:read"] })
        if (error !== null) {
          change({ creating: false, createError: connectedAppsFailure(error, CONNECTED_APPS_TEXT.keysCreateFailed) })
          return false
        }
        const listed: McpKey = { id: data.id, name: data.name, scopes: data.scopes, createdAt: data.createdAt, lastUsedAt: null }
        const { keys } = current
        change({
          creating: false,
          created: data,
          copy: "idle",
          keys: keys.kind === "ready" ? { kind: "ready", items: [listed, ...keys.items] } : keys,
        })
        return true
      } catch (thrown) {
        reportThrown(WHERE, thrown)
        change({ creating: false, createError: CONNECTED_APPS_TEXT.keysCreateFailed })
        return false
      }
    },
    dismissCreated() {
      change({ created: null, copy: "idle" })
    },
    async copyCreated() {
      const { created } = current
      if (created === null) return
      change({ copy: (await writeClipboard(created.key)) ? "copied" : "failed" })
    },
    dispose() {
      live = false
      listeners.clear()
    },
  }
}
