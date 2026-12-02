<script lang="ts">
  import {
    CONNECTED_APPS_TEXT as TEXT,
    KEY_ACCESS_CHOICES,
    createConnectedAppsController,
    describeScopes,
    grantTitle,
    shortDate,
    type ConnectedAppsController,
    type ConnectedAppsView,
  } from "@supatype/client/bindings"
  import type { ConnectedAppsProps } from "./connected-apps-types.js"

  /**
   * The signed-in user's side of the app MCP: the apps they have approved, and the API keys they made
   * for scripts and agents without a browser. Each can be revoked from here, and a key can be made;
   * its secret is shown once.
   */
  let { api }: ConnectedAppsProps = $props()

  let view = $state.raw<ConnectedAppsView | null>(null)
  let controller: ConnectedAppsController | null = null
  let name = $state("")
  let choice = $state(0)

  // One controller per api. An effect, so a server render asks nothing.
  $effect(() => {
    const mine = createConnectedAppsController(api)
    controller = mine
    view = mine.view()
    const stop = mine.subscribe(() => {
      view = mine.view()
    })
    mine.load()
    return () => {
      stop()
      mine.dispose()
      controller = null
    }
  })

  async function create(): Promise<void> {
    if (controller === null) return
    if (await controller.createKey(name, choice)) name = ""
  }
</script>

{#if view === null}
  <div class="supatype-connected-apps" data-state="loading"></div>
{:else}
  {@const now = view}
  <div class="supatype-connected-apps">
    <section class="supatype-connected-apps__apps">
      <h2 class="supatype-connected-apps__heading">{TEXT.appsTitle}</h2>
      <p class="supatype-connected-apps__intro">{TEXT.appsIntro}</p>
      {#if now.grants.kind === "loading"}
        <p class="supatype-connected-apps__notice">{TEXT.appsLoading}</p>
      {:else if now.grants.kind === "failed"}
        <div class="supatype-connected-apps__failed">
          <p class="supatype-connected-apps__error" role="alert">{now.grants.message}</p>
          <button type="button" class="supatype-connected-apps__retry" onclick={() => controller?.reload("grants")}>{TEXT.tryAgain}</button>
        </div>
      {:else if now.grants.items.length === 0}
        <p class="supatype-connected-apps__empty">{TEXT.appsEmpty}</p>
      {:else}
        <table class="supatype-connected-apps__table">
          <thead>
            <tr>
              <th scope="col">{TEXT.columnApp}</th>
              <th scope="col">{TEXT.columnAccess}</th>
              <th scope="col">{TEXT.columnGranted}</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {#each now.grants.items as grant (grant.client.id)}
              {@const busy = now.revokingGrants.includes(grant.client.id)}
              <tr class="supatype-connected-apps__row">
                <td>{grantTitle(grant)}</td>
                <td>{describeScopes(grant.scopes).join(", ")}</td>
                <td>{shortDate(grant.grantedAt)}</td>
                <td>
                  <button type="button" class="supatype-connected-apps__revoke" disabled={busy} onclick={() => void controller?.revokeGrant(grant.client.id)}>
                    {busy ? TEXT.revoking : TEXT.revoke}
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
      {#if now.grantError !== null}
        <p class="supatype-connected-apps__error" role="alert">{now.grantError}</p>
      {/if}
    </section>

    <section class="supatype-connected-apps__keys">
      <h2 class="supatype-connected-apps__heading">{TEXT.keysTitle}</h2>
      <p class="supatype-connected-apps__intro">{TEXT.keysIntro}</p>
      {#if now.created === null}
        <div class="supatype-connected-apps__new-key">
          <label>
            {TEXT.nameLabel}
            <input class="supatype-connected-apps__name" type="text" placeholder={TEXT.namePlaceholder} bind:value={name} />
          </label>
          <label>
            {TEXT.accessLabel}
            <select class="supatype-connected-apps__access" value={String(choice)} onchange={(event) => (choice = Number(event.currentTarget.value))}>
              {#each KEY_ACCESS_CHOICES as option, index (option.label)}
                <option value={String(index)}>{option.label}</option>
              {/each}
            </select>
          </label>
          <button type="button" class="supatype-connected-apps__create" disabled={now.creating} onclick={() => void create()}>
            {now.creating ? TEXT.creating : TEXT.createKey}
          </button>
          {#if now.createError !== null}
            <p class="supatype-connected-apps__error" role="alert">{now.createError}</p>
          {/if}
        </div>
      {:else}
        <div class="supatype-connected-apps__created">
          <p class="supatype-connected-apps__created-title">{TEXT.newKeyTitle}</p>
          <code class="supatype-connected-apps__secret" aria-label={TEXT.newKeyLabel}>{now.created.key}</code>
          <p class="supatype-connected-apps__warning" role="alert">{TEXT.newKeyWarning}</p>
          {#if now.copy === "failed"}
            <p class="supatype-connected-apps__copy-error">{TEXT.copyFailed}</p>
          {/if}
          <div class="supatype-connected-apps__actions">
            <button type="button" class="supatype-connected-apps__copy" onclick={() => void controller?.copyCreated()}>
              {now.copy === "copied" ? TEXT.copied : TEXT.copy}
            </button>
            <button type="button" class="supatype-connected-apps__done" onclick={() => controller?.dismissCreated()}>{TEXT.done}</button>
          </div>
        </div>
      {/if}
      {#if now.keys.kind === "loading"}
        <p class="supatype-connected-apps__notice">{TEXT.keysLoading}</p>
      {:else if now.keys.kind === "failed"}
        <div class="supatype-connected-apps__failed">
          <p class="supatype-connected-apps__error" role="alert">{now.keys.message}</p>
          <button type="button" class="supatype-connected-apps__retry" onclick={() => controller?.reload("keys")}>{TEXT.tryAgain}</button>
        </div>
      {:else if now.keys.items.length === 0}
        <p class="supatype-connected-apps__empty">{TEXT.keysEmpty}</p>
      {:else}
        <table class="supatype-connected-apps__table">
          <thead>
            <tr>
              <th scope="col">{TEXT.columnName}</th>
              <th scope="col">{TEXT.columnAccess}</th>
              <th scope="col">{TEXT.columnCreated}</th>
              <th scope="col">{TEXT.columnLastUsed}</th>
              <th scope="col"></th>
            </tr>
          </thead>
          <tbody>
            {#each now.keys.items as key (key.id)}
              {@const busy = now.revokingKeys.includes(key.id)}
              <tr class="supatype-connected-apps__row">
                <td>{key.name}</td>
                <td>{describeScopes(key.scopes).join(", ")}</td>
                <td>{shortDate(key.createdAt)}</td>
                <td>{key.lastUsedAt === null ? TEXT.neverUsed : shortDate(key.lastUsedAt)}</td>
                <td>
                  <button type="button" class="supatype-connected-apps__revoke" disabled={busy} onclick={() => void controller?.revokeKey(key.id)}>
                    {busy ? TEXT.revoking : TEXT.revoke}
                  </button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
      {#if now.keyError !== null}
        <p class="supatype-connected-apps__error" role="alert">{now.keyError}</p>
      {/if}
    </section>
  </div>
{/if}
