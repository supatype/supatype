// @vitest-environment jsdom
/**
 * `ConnectedApps` for Vue: the signed-in user's approved apps and MCP API keys, each with Revoke, and
 * a way to make a key. The behaviour is the one every framework owes, in `describeConnectedAppsBinding`;
 * this file only says how to draw it with Vue.
 */

import { createApp, h } from "vue"
import { describeConnectedAppsBinding, type ConnectedAppsMountProps } from "../../client/tests/helpers/connected-apps-binding.js"
import { ConnectedApps } from "../src/ConnectedApps.js"

describeConnectedAppsBinding("Vue", (props: ConnectedAppsMountProps) => {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const app = createApp({ render: () => h(ConnectedApps, { api: props.api }) })
  app.mount(container)
  return { container, unmount: () => app.unmount() }
})
