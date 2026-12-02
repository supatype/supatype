import { For, Show, createSignal, onCleanup, onMount, type JSX } from "solid-js"
import {
  CONNECTED_APPS_TEXT as TEXT,
  KEY_ACCESS_CHOICES,
  createConnectedAppsController,
  describeScopes,
  grantTitle,
  shortDate,
  type ConnectedAppsApi,
  type ConnectedAppsController,
  type ConnectedAppsView,
  type ListState,
} from "@supatype/client/bindings"

/**
 * The signed-in user's side of the app MCP: the apps they have approved, and the API keys they made
 * for scripts and agents without a browser. Each can be revoked from here, and a key can be made; its
 * secret is shown once. Unstyled: semantic markup under stable `supatype-connected-apps` class names
 * and no inline styles, so it works under a strict CSP.
 *
 * Real Solid JSX, compiled when the package is built: a DOM build for the browser, a server build for
 * Node (so SolidStart can render it) and the JSX source under the `solid` condition.
 *
 * @example
 * ```tsx
 * <ConnectedApps api={client.auth} />
 * ```
 */

export type { ConnectedAppsApi }

export interface ConnectedAppsProps {
  /** `client.auth`. */
  api: ConnectedAppsApi
}

const ROOT = "supatype-connected-apps"

/** A table of rows, or the empty sentence. */
function Rows(props: { columns: string[]; empty: string; count: number; children: JSX.Element }): JSX.Element {
  return (
    <Show when={props.count > 0} fallback={<p class={`${ROOT}__empty`}>{props.empty}</p>}>
      <table class={`${ROOT}__table`}>
        <thead>
          <tr>
            <For each={props.columns}>{(column) => <th scope="col">{column}</th>}</For>
          </tr>
        </thead>
        <tbody>{props.children}</tbody>
      </table>
    </Show>
  )
}

/** The body of a section: a notice while loading, the failure, or the list. */
function Loaded<T>(props: { state: ListState<T>; loading: string; onRetry: () => void; children: (items: T[]) => JSX.Element }): JSX.Element {
  const state = (): ListState<T> => props.state
  return (
    <>
      <Show when={state().kind === "loading"}>
        <p class={`${ROOT}__notice`}>{props.loading}</p>
      </Show>
      <Show when={state().kind === "failed"}>
        <div class={`${ROOT}__failed`}>
          <p class={`${ROOT}__error`} role="alert">
            {(() => {
              const now = state()
              return now.kind === "failed" ? now.message : ""
            })()}
          </p>
          <button type="button" class={`${ROOT}__retry`} onClick={props.onRetry}>
            {TEXT.tryAgain}
          </button>
        </div>
      </Show>
      {(() => {
        const now = state()
        return now.kind === "ready" ? props.children(now.items) : null
      })()}
    </>
  )
}

function RevokeError(props: { message: string | null }): JSX.Element {
  return (
    <Show when={props.message}>
      {(message) => (
        <p class={`${ROOT}__error`} role="alert">
          {message()}
        </p>
      )}
    </Show>
  )
}

function RevokeButton(props: { busy: boolean; onRevoke: () => void }): JSX.Element {
  return (
    <button type="button" class={`${ROOT}__revoke`} disabled={props.busy} onClick={props.onRevoke}>
      {props.busy ? TEXT.revoking : TEXT.revoke}
    </button>
  )
}

function AppsSection(props: { view: ConnectedAppsView; controller: ConnectedAppsController }): JSX.Element {
  return (
    <section class={`${ROOT}__apps`}>
      <h2 class={`${ROOT}__heading`}>{TEXT.appsTitle}</h2>
      <p class={`${ROOT}__intro`}>{TEXT.appsIntro}</p>
      <Loaded state={props.view.grants} loading={TEXT.appsLoading} onRetry={() => props.controller.reload("grants")}>
        {(grants) => (
          <Rows columns={[TEXT.columnApp, TEXT.columnAccess, TEXT.columnGranted, ""]} empty={TEXT.appsEmpty} count={grants.length}>
            <For each={grants}>
              {(grant) => (
                <tr class={`${ROOT}__row`}>
                  <td>{grantTitle(grant)}</td>
                  <td>{describeScopes(grant.scopes).join(", ")}</td>
                  <td>{shortDate(grant.grantedAt)}</td>
                  <td>
                    <RevokeButton busy={props.view.revokingGrants.includes(grant.client.id)} onRevoke={() => void props.controller.revokeGrant(grant.client.id)} />
                  </td>
                </tr>
              )}
            </For>
          </Rows>
        )}
      </Loaded>
      <RevokeError message={props.view.grantError} />
    </section>
  )
}

/** A key just made: the only time its secret is on screen. */
function CreatedKey(props: { view: ConnectedAppsView; secret: string; controller: ConnectedAppsController }): JSX.Element {
  return (
    <div class={`${ROOT}__created`}>
      <p class={`${ROOT}__created-title`}>{TEXT.newKeyTitle}</p>
      <code class={`${ROOT}__secret`} aria-label={TEXT.newKeyLabel}>
        {props.secret}
      </code>
      <p class={`${ROOT}__warning`} role="alert">
        {TEXT.newKeyWarning}
      </p>
      {props.view.copy === "failed" ? <p class={`${ROOT}__copy-error`}>{TEXT.copyFailed}</p> : null}
      <div class={`${ROOT}__actions`}>
        <button type="button" class={`${ROOT}__copy`} onClick={() => void props.controller.copyCreated()}>
          {props.view.copy === "copied" ? TEXT.copied : TEXT.copy}
        </button>
        <button type="button" class={`${ROOT}__done`} onClick={() => props.controller.dismissCreated()}>
          {TEXT.done}
        </button>
      </div>
    </div>
  )
}

/** Name a key, pick its access, make it. */
function NewKeyForm(props: { view: ConnectedAppsView; controller: ConnectedAppsController }): JSX.Element {
  const [name, setName] = createSignal("")
  const [choice, setChoice] = createSignal(0)
  const create = (): void => {
    void props.controller.createKey(name(), choice()).then((made) => {
      if (made) setName("")
    })
  }
  return (
    <div class={`${ROOT}__new-key`}>
      <label>
        {TEXT.nameLabel}
        <input class={`${ROOT}__name`} type="text" placeholder={TEXT.namePlaceholder} value={name()} onInput={(event) => setName(event.currentTarget.value)} />
      </label>
      <label>
        {TEXT.accessLabel}
        <select class={`${ROOT}__access`} value={String(choice())} onChange={(event) => setChoice(Number(event.currentTarget.value))}>
          <For each={KEY_ACCESS_CHOICES}>{(option, index) => <option value={String(index())}>{option.label}</option>}</For>
        </select>
      </label>
      <button type="button" class={`${ROOT}__create`} disabled={props.view.creating} onClick={create}>
        {props.view.creating ? TEXT.creating : TEXT.createKey}
      </button>
      <RevokeError message={props.view.createError} />
    </div>
  )
}

function KeysSection(props: { view: ConnectedAppsView; controller: ConnectedAppsController }): JSX.Element {
  return (
    <section class={`${ROOT}__keys`}>
      <h2 class={`${ROOT}__heading`}>{TEXT.keysTitle}</h2>
      <p class={`${ROOT}__intro`}>{TEXT.keysIntro}</p>
      <Show when={props.view.created} fallback={<NewKeyForm view={props.view} controller={props.controller} />}>
        {(created) => <CreatedKey view={props.view} secret={created().key} controller={props.controller} />}
      </Show>
      <Loaded state={props.view.keys} loading={TEXT.keysLoading} onRetry={() => props.controller.reload("keys")}>
        {(keys) => (
          <Rows columns={[TEXT.columnName, TEXT.columnAccess, TEXT.columnCreated, TEXT.columnLastUsed, ""]} empty={TEXT.keysEmpty} count={keys.length}>
            <For each={keys}>
              {(key) => (
                <tr class={`${ROOT}__row`}>
                  <td>{key.name}</td>
                  <td>{describeScopes(key.scopes).join(", ")}</td>
                  <td>{shortDate(key.createdAt)}</td>
                  <td>{key.lastUsedAt === null ? TEXT.neverUsed : shortDate(key.lastUsedAt)}</td>
                  <td>
                    <RevokeButton busy={props.view.revokingKeys.includes(key.id)} onRevoke={() => void props.controller.revokeKey(key.id)} />
                  </td>
                </tr>
              )}
            </For>
          </Rows>
        )}
      </Loaded>
      <RevokeError message={props.view.keyError} />
    </section>
  )
}

export function ConnectedApps(props: ConnectedAppsProps): JSX.Element {
  const [state, setState] = createSignal<{ view: ConnectedAppsView; controller: ConnectedAppsController } | null>(null)

  // Not before mount: a server render asks nothing.
  onMount(() => {
    const mine = createConnectedAppsController(props.api)
    const show = (): void => {
      setState(() => ({ view: mine.view(), controller: mine }))
    }
    show()
    const stop = mine.subscribe(show)
    mine.load()
    onCleanup(() => {
      stop()
      mine.dispose()
    })
  })

  return (
    <Show when={state()} fallback={<div class={ROOT} data-state="loading" />}>
      {(now) => (
        <div class={ROOT}>
          <AppsSection view={now().view} controller={now().controller} />
          <KeysSection view={now().view} controller={now().controller} />
        </div>
      )}
    </Show>
  )
}
