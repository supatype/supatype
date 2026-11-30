// @vitest-environment jsdom
/**
 * `McpConsent` for Vue: the one approval screen, signing the person in first, then showing who is
 * asking and answering Approve or Deny. The behaviour is the one every framework owes, in
 * `describeConsentBinding`; this file only says how to draw it with Vue.
 */

import { createApp, h, ref } from "vue"
import { describeConsentBinding, type ConsentMountProps } from "../../client/tests/helpers/consent-binding.js"
import { McpConsent } from "../src/McpConsent.js"

describeConsentBinding("Vue", (props: ConsentMountProps) => {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const state = ref(props.state)
  const app = createApp({
    render: () =>
      h(
        McpConsent,
        {
          request: { oauth: props.oauth, authorizationId: props.authorizationId, serverName: props.serverName },
          auth: { state: state.value, onSignOut: props.onSignOut },
          options: { navigate: props.navigate },
        },
        { "sign-in": () => h("p", "sign in here") },
      ),
  })
  app.mount(container)
  return { container, unmount: () => app.unmount(), setState: (next) => (state.value = next) }
})
