// @vitest-environment jsdom
/**
 * `ConnectedApps` for Svelte: the signed-in user's approved apps and MCP API keys, each with Revoke,
 * and a way to make a key. The behaviour is the one every framework owes, in
 * `describeConnectedAppsBinding`; this file only says how to draw it with Svelte.
 */

import { flushSync, mount, unmount } from "svelte"
import { describeConnectedAppsBinding, type ConnectedAppsMountProps } from "../../client/tests/helpers/connected-apps-binding.js"
import ConnectedApps from "../src/ConnectedApps.svelte"

describeConnectedAppsBinding("Svelte", (props: ConnectedAppsMountProps) => {
  const container = document.createElement("div")
  document.body.appendChild(container)
  const component = mount(ConnectedApps, { target: container, props: { api: props.api } })
  flushSync()
  return { container, unmount: () => void unmount(component) }
})
