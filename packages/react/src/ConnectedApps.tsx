"use client"

import React, { useCallback, useEffect, useRef, useState } from "react"
import type { CreatedMcpKey, McpKey, McpKeysApi, OAuthApi, OAuthGrant, SupatypeError } from "@supatype/client"
import {
  CONNECTED_APPS_TEXT as TEXT,
  KEY_ACCESS_CHOICES,
  connectedAppsFailure,
  describeScopes,
  grantTitle,
  reportThrown,
  shortDate,
} from "@supatype/client/bindings"
import { Button, Card, Input, Select, Table, TBody, Td, Th, THead, Tr } from "@supatype/ui"
import { useSupatype } from "./context.js"

/**
 * The signed-in user's side of the app MCP: the apps they have approved, and the API keys they made
 * for scripts and agents without a browser. Each can be revoked from here. Drop it in a settings page
 * inside a `<SupatypeProvider>`, or pass `api` (`client.auth`) to use it elsewhere.
 */

/** The two parts of `client.auth` this screen reads and writes. */
export interface ConnectedAppsApi {
  oauth: OAuthApi
  mcpKeys: McpKeysApi
}

export interface ConnectedAppsProps {
  /** `client.auth`. Default: the client from the nearest `<SupatypeProvider>`. */
  api?: ConnectedAppsApi | undefined
}

type Called<T> = Promise<{ data: T; error: null } | { data: null; error: SupatypeError }>

type ListState<T> = { kind: "loading" } | { kind: "failed"; message: string } | { kind: "ready"; items: T[] }

const MUTED = "text-sm text-neutral-600 dark:text-neutral-400"
const HEADING = "text-lg font-semibold text-neutral-900 dark:text-neutral-100"
const ALERT = "text-sm text-red-700 dark:text-red-400"

/** What a list's load and revoke say when they fail. */
interface ListWords {
  loadFailed: string
  revokeFailed: string
}

/** One list the user can read and cut entries from. `revoke` runs one call and answers with why it failed, if it did. */
function useList<T>(load: () => Called<T[]>, words: ListWords) {
  const [state, setState] = useState<ListState<T>>({ kind: "loading" })
  const [revokeError, setRevokeError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // `load` and `words` are fresh objects each render; the list reloads only on a retry, so the load reads them from here.
  const latest = useRef({ load, words })
  useEffect(() => {
    latest.current = { load, words }
  })

  useEffect(() => {
    let live = true
    const { load: current, words: wording } = latest.current
    setState({ kind: "loading" })
    current().then(
      ({ data, error }) => {
        if (!live) return
        setState(error === null ? { kind: "ready", items: data } : { kind: "failed", message: connectedAppsFailure(error, wording.loadFailed) })
      },
      (thrown: unknown) => {
        reportThrown("ConnectedApps", thrown)
        if (live) setState({ kind: "failed", message: wording.loadFailed })
      },
    )
    return () => {
      live = false
    }
  }, [attempt])

  const remove = useCallback(
    async (call: () => Called<null>, drop: (item: T) => boolean): Promise<void> => {
      setRevokeError(null)
      try {
        const { error } = await call()
        if (error !== null) return setRevokeError(connectedAppsFailure(error, words.revokeFailed))
        setState((now) => (now.kind === "ready" ? { kind: "ready", items: now.items.filter((item) => !drop(item)) } : now))
      } catch (thrown) {
        reportThrown("ConnectedApps", thrown)
        setRevokeError(words.revokeFailed)
      }
    },
    [words.revokeFailed],
  )

  const prepend = useCallback((item: T): void => {
    setState((now) => (now.kind === "ready" ? { kind: "ready", items: [item, ...now.items] } : now))
  }, [])

  return { state, revokeError, remove, prepend, retry: () => setAttempt((n) => n + 1) }
}

function Failed({ message, onRetry }: { message: string; onRetry(): void }): React.ReactElement {
  return (
    <div className="space-y-2" role="alert">
      <p className={ALERT}>{message}</p>
      <Button type="button" variant="secondary" size="sm" onClick={onRetry}>
        {TEXT.tryAgain}
      </Button>
    </div>
  )
}

/** A heading, its one-line explanation and whatever the list needs under them. */
function Section(props: { title: string; intro: string; children: React.ReactNode }): React.ReactElement {
  return (
    <Card className="space-y-4">
      <div className="space-y-1">
        <h2 className={HEADING}>{props.title}</h2>
        <p className={MUTED}>{props.intro}</p>
      </div>
      {props.children}
    </Card>
  )
}

function RevokeError({ message }: { message: string | null }): React.ReactNode {
  if (message === null) return null
  return (
    <p className={ALERT} role="alert">
      {message}
    </p>
  )
}

function RevokeButton({ onRevoke }: { onRevoke(): Promise<void> }): React.ReactElement {
  const [busy, setBusy] = useState(false)
  const revoke = (): void => {
    setBusy(true)
    onRevoke().finally(() => setBusy(false))
  }
  return (
    <Button type="button" variant="danger" size="sm" disabled={busy} onClick={revoke}>
      {busy ? TEXT.revoking : TEXT.revoke}
    </Button>
  )
}

/** A table of rows, or the empty sentence. */
function Rows(props: { columns: string[]; empty: string; rows: React.ReactNode[] }): React.ReactElement {
  if (props.rows.length === 0) return <p className={MUTED}>{props.empty}</p>
  return (
    <Table>
      <THead>
        <Tr>
          {props.columns.map((column) => (
            <Th key={column || "actions"}>{column}</Th>
          ))}
        </Tr>
      </THead>
      <TBody>{props.rows}</TBody>
    </Table>
  )
}

/** The body of a section: a notice while loading, the failure, or the list. */
function Loaded<T>(props: { state: ListState<T>; loading: string; onRetry(): void; children: (items: T[]) => React.ReactNode }): React.ReactNode {
  const { state } = props
  if (state.kind === "loading") return <p className={MUTED}>{props.loading}</p>
  if (state.kind === "failed") return <Failed message={state.message} onRetry={props.onRetry} />
  return props.children(state.items)
}

const GRANT_WORDS: ListWords = { loadFailed: TEXT.appsLoadFailed, revokeFailed: TEXT.appsRevokeFailed }
const KEY_WORDS: ListWords = { loadFailed: TEXT.keysLoadFailed, revokeFailed: TEXT.keysRevokeFailed }

function AppsSection({ oauth }: { oauth: OAuthApi }): React.ReactElement {
  const { state, revokeError, remove, retry } = useList<OAuthGrant>(() => oauth.listGrants(), GRANT_WORDS)
  return (
    <Section title={TEXT.appsTitle} intro={TEXT.appsIntro}>
      <Loaded state={state} loading={TEXT.appsLoading} onRetry={retry}>
        {(grants) => (
          <Rows
            columns={[TEXT.columnApp, TEXT.columnAccess, TEXT.columnGranted, ""]}
            empty={TEXT.appsEmpty}
            rows={grants.map((grant) => (
              <Tr key={grant.client.id}>
                <Td>{grantTitle(grant)}</Td>
                <Td>{describeScopes(grant.scopes).join(", ")}</Td>
                <Td>{shortDate(grant.grantedAt)}</Td>
                <Td>
                  <RevokeButton onRevoke={() => remove(() => oauth.revokeGrant(grant.client.id), (g) => g.client.id === grant.client.id)} />
                </Td>
              </Tr>
            ))}
          />
        )}
      </Loaded>
      <RevokeError message={revokeError} />
    </Section>
  )
}

/** Put a key's secret in the clipboard. Resolves to whether it got there. */
async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/** A key just made: the only time its secret is on screen. */
function CreatedKey({ created, onDone }: { created: CreatedMcpKey; onDone(): void }): React.ReactElement {
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle")
  const copyKey = (): void => {
    void copyToClipboard(created.key).then((worked) => setCopy(worked ? "copied" : "failed"))
  }
  return (
    <div className="space-y-2 rounded-lg border border-neutral-200 p-4 dark:border-neutral-800">
      <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{TEXT.newKeyTitle}</p>
      <code className="block break-all text-sm text-neutral-900 dark:text-neutral-100" aria-label={TEXT.newKeyLabel}>
        {created.key}
      </code>
      <p className={ALERT} role="alert">
        {TEXT.newKeyWarning}
      </p>
      {copy === "failed" && <p className={ALERT}>{TEXT.copyFailed}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={copyKey}>
          {copy === "copied" ? TEXT.copied : TEXT.copy}
        </Button>
        <Button type="button" variant="primary" size="sm" onClick={onDone}>
          {TEXT.done}
        </Button>
      </div>
    </div>
  )
}

/** Name a key, pick its access, make it. `onCreated` gets the key, secret included. */
function NewKeyForm({ mcpKeys, onCreated }: { mcpKeys: McpKeysApi; onCreated(created: CreatedMcpKey): void }): React.ReactElement {
  const [name, setName] = useState("")
  const [choice, setChoice] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    if (name.trim() === "") return setProblem(TEXT.nameRequired)
    setProblem(null)
    setBusy(true)
    try {
      const { data, error } = await mcpKeys.create({ name: name.trim(), scopes: KEY_ACCESS_CHOICES[choice]?.scopes ?? ["mcp:read"] })
      if (error !== null) return setProblem(connectedAppsFailure(error, TEXT.keysCreateFailed))
      setName("")
      onCreated(data)
    } catch (thrown) {
      reportThrown("ConnectedApps", thrown)
      setProblem(TEXT.keysCreateFailed)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input label={TEXT.nameLabel} placeholder={TEXT.namePlaceholder} value={name} onChange={(e) => setName(e.target.value)} {...(problem !== null && { error: problem })} />
      <Select label={TEXT.accessLabel} value={String(choice)} onChange={(e) => setChoice(Number(e.target.value))}>
        {KEY_ACCESS_CHOICES.map((c, index) => (
          <option key={c.label} value={String(index)}>
            {c.label}
          </option>
        ))}
      </Select>
      <Button type="button" disabled={busy} onClick={() => void submit()}>
        {busy ? TEXT.creating : TEXT.createKey}
      </Button>
    </div>
  )
}

function KeysSection({ mcpKeys }: { mcpKeys: McpKeysApi }): React.ReactElement {
  const { state, revokeError, remove, prepend, retry } = useList<McpKey>(() => mcpKeys.list(), KEY_WORDS)
  const [created, setCreated] = useState<CreatedMcpKey | null>(null)
  const onCreated = (key: CreatedMcpKey): void => {
    setCreated(key)
    prepend({ id: key.id, name: key.name, scopes: key.scopes, createdAt: key.createdAt, lastUsedAt: null })
  }
  return (
    <Section title={TEXT.keysTitle} intro={TEXT.keysIntro}>
      {created === null ? <NewKeyForm mcpKeys={mcpKeys} onCreated={onCreated} /> : <CreatedKey created={created} onDone={() => setCreated(null)} />}
      <Loaded state={state} loading={TEXT.keysLoading} onRetry={retry}>
        {(keys) => (
          <Rows
            columns={[TEXT.columnName, TEXT.columnAccess, TEXT.columnCreated, TEXT.columnLastUsed, ""]}
            empty={TEXT.keysEmpty}
            rows={keys.map((key) => (
              <Tr key={key.id}>
                <Td>{key.name}</Td>
                <Td>{describeScopes(key.scopes).join(", ")}</Td>
                <Td>{shortDate(key.createdAt)}</Td>
                <Td>{key.lastUsedAt === null ? TEXT.neverUsed : shortDate(key.lastUsedAt)}</Td>
                <Td>
                  <RevokeButton onRevoke={() => remove(() => mcpKeys.revoke(key.id), (k) => k.id === key.id)} />
                </Td>
              </Tr>
            ))}
          />
        )}
      </Loaded>
      <RevokeError message={revokeError} />
    </Section>
  )
}

function ConnectedAppsView({ api }: { api: ConnectedAppsApi }): React.ReactElement {
  return (
    <div className="space-y-6">
      <AppsSection oauth={api.oauth} />
      <KeysSection mcpKeys={api.mcpKeys} />
    </div>
  )
}

function ConnectedAppsFromProvider(): React.ReactElement {
  return <ConnectedAppsView api={useSupatype().auth} />
}

/**
 * The apps the signed-in user has approved and their MCP API keys, each with Revoke, and a way to
 * make a key. A new key's secret is shown once.
 */
export function ConnectedApps({ api }: ConnectedAppsProps): React.ReactElement {
  return api === undefined ? <ConnectedAppsFromProvider /> : <ConnectedAppsView api={api} />
}
