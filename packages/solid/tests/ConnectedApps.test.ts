// @vitest-environment jsdom
/**
 * `ConnectedApps` for Solid: the signed-in user's approved apps and MCP API keys, each with Revoke,
 * and a way to make a key. The behaviour is the one every framework owes, in
 * `describeConnectedAppsBinding`; this file only says how to draw it with Solid.
 */

import { createComponent } from "solid-js"
import { render } from "solid-js/web"
import { describeConnectedAppsBinding, type ConnectedAppsMountProps } from "../../client/tests/helpers/connected-apps-binding.js"
import { ConnectedApps } from "../src/ConnectedApps.js"

describeConnectedAppsBinding("Solid", (props: ConnectedAppsMountProps) => {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const dispose = render(() => createComponent(ConnectedApps, { api: props.api }), container)
  return { container, unmount: dispose }
})
