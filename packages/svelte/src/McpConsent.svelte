<script lang="ts">
  import {
    CONSENT_TEXT,
    clientIdentity,
    consentHeadline,
    createConsentController,
    describeScopes,
    redirectHost,
    type ConsentController,
    type ConsentPhase,
  } from "@supatype/client/bindings"
  import type { McpConsentProps } from "./mcp-consent-types.js"

  /**
   * The one screen where a person approves or denies an app asking to connect: an MCP client such as
   * Claude or Cursor, asking for access to an app's data. Pass the app's own sign-in as the `signIn`
   * snippet; it is shown while no one is signed in.
   */
  let { request, auth, options, signIn }: McpConsentProps = $props()

  let phase = $state.raw<ConsentPhase>({ kind: "loading" })
  let attempt = $state(0)
  let controller: ConsentController | null = null

  // One controller per request while signed in. An effect, so a server render asks nothing.
  $effect(() => {
    void attempt
    if (auth.state !== "signed-in") return
    const mine = createConsentController({
      oauth: request.oauth,
      authorizationId: request.authorizationId,
      navigate: (url) => (options?.navigate ?? ((to: string) => window.location.assign(to)))(url),
    })
    controller = mine
    phase = mine.phase()
    const stop = mine.subscribe(() => {
      phase = mine.phase()
    })
    mine.load()
    return () => {
      stop()
      mine.dispose()
      controller = null
    }
  })

  function signOut(onSignOut: () => Promise<void>): void {
    onSignOut().catch(() => controller?.refuse(CONSENT_TEXT.signOutFailed))
  }
</script>

{#if auth.state === "signed-out"}
  {@render signIn?.()}
{:else if auth.state === "loading"}
  <div class="supatype-mcp-consent" data-state="loading">
    <p class="supatype-mcp-consent__notice">{CONSENT_TEXT.checkingSignIn}</p>
  </div>
{:else if phase.kind === "ask"}
  {@const authorization = phase.authorization}
  {@const headline = consentHeadline(authorization, request.serverName)}
  {@const identity = clientIdentity(authorization.client)}
  <div class="supatype-mcp-consent" data-state="ask">
    <h1 class="supatype-mcp-consent__title"><span class="supatype-mcp-consent__client">{headline.client}</span>{headline.rest}</h1>
    {#if identity.host !== null}
      <p class="supatype-mcp-consent__identified">{CONSENT_TEXT.identifiedIntro}<strong class="supatype-mcp-consent__identified-host">{identity.host}</strong>{CONSENT_TEXT.identifiedNote}</p>
    {/if}
    {#if identity.unverified}
      <p class="supatype-mcp-consent__unverified"><span class="supatype-mcp-consent__badge">{CONSENT_TEXT.unverifiedBadge}</span>{CONSENT_TEXT.unverifiedNote}</p>
    {/if}
    {#if authorization.client.uri !== ""}
      <p class="supatype-mcp-consent__client-uri">{authorization.client.uri}</p>
    {/if}
    <div class="supatype-mcp-consent__scopes">
      <p class="supatype-mcp-consent__scopes-intro">{CONSENT_TEXT.scopesIntro}</p>
      <ul aria-label={CONSENT_TEXT.scopesLabel}>
        {#each describeScopes(authorization.scopes) as words (words)}
          <li>{words}</li>
        {/each}
      </ul>
    </div>
    <p class="supatype-mcp-consent__redirect">
      {CONSENT_TEXT.redirectIntro}<strong class="supatype-mcp-consent__host">{redirectHost(authorization.redirectUri)}</strong><br /><code class="supatype-mcp-consent__address">{authorization.redirectUri}</code>
    </p>
    <p class="supatype-mcp-consent__warning" role="alert">{CONSENT_TEXT.warning}</p>
    <div class="supatype-mcp-consent__actions">
      <button type="button" class="supatype-mcp-consent__deny" onclick={() => controller?.answer("deny")}>{CONSENT_TEXT.deny}</button>
      <button type="button" class="supatype-mcp-consent__approve" onclick={() => controller?.answer("approve")}>{CONSENT_TEXT.approve}</button>
    </div>
  </div>
{:else if phase.kind === "refused"}
  {@const onSignOut = auth.onSignOut}
  <div class="supatype-mcp-consent" data-state="refused">
    <h1 class="supatype-mcp-consent__title">{CONSENT_TEXT.refusedTitle}</h1>
    <p class="supatype-mcp-consent__error" role="alert">{phase.message}</p>
    <div class="supatype-mcp-consent__actions">
      {#if onSignOut !== undefined}
        <button type="button" class="supatype-mcp-consent__sign-out" onclick={() => signOut(onSignOut)}>{CONSENT_TEXT.signOut}</button>
      {/if}
      <button type="button" class="supatype-mcp-consent__retry" onclick={() => attempt++}>{CONSENT_TEXT.tryAgain}</button>
    </div>
  </div>
{:else}
  <div class="supatype-mcp-consent" data-state={phase.kind}>
    <p class="supatype-mcp-consent__notice">{phase.kind === "leaving" ? CONSENT_TEXT.leaving : CONSENT_TEXT.checkingRequest}</p>
  </div>
{/if}
