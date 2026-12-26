import React, { createContext, useContext } from "react"

/** Where the editor's floating chrome (bars, menus, popovers) is drawn: the page body, a shadow root or any element. */
export type PortalRoot = ShadowRoot | HTMLElement

const PortalRootContext = createContext<PortalRoot | null>(null)

/**
 * Draws every bar, menu and popover of the editors below it into `root` instead of `document.body`.
 * A host that mounts the editor inside a customer's page gives it a shadow root, so the page's
 * styles cannot reach the chrome and the chrome's cannot leak into the page.
 */
export function PortalRootProvider({ root, children }: { root: PortalRoot; children: React.ReactNode }): React.ReactElement {
  return <PortalRootContext.Provider value={root}>{children}</PortalRootContext.Provider>
}

/** The element the editor's chrome is portaled into: the nearest provider's root, else `document.body`. */
export function usePortalRoot(): PortalRoot {
  return useContext(PortalRootContext) ?? document.body
}

/** Whether `root` is a shadow root. Safe where there is no DOM, as in a server render. */
export function isShadowRoot(root: PortalRoot): root is ShadowRoot {
  return typeof ShadowRoot !== "undefined" && root instanceof ShadowRoot
}

/** Whether `target` is the host element of `root`, which is how a focus event inside a shadow root looks from the document. */
export function isPortalHost(root: PortalRoot, target: EventTarget | null): boolean {
  return isShadowRoot(root) && target === root.host
}
