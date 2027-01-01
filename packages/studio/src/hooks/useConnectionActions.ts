import { useState } from "react"
import { useStudioClient } from "../StudioCore.js"
import { checkNow, connectKey, disconnect, saveSiteAddress, type Connection, type PastedKey } from "../lib/integrations-admin.js"

export type PendingAction = "connect" | "disconnect" | "check" | "site"

export interface ConnectionActions {
  pending: PendingAction | null
  error: string | null
  /** Why the last key was not accepted, shown where the key was typed. */
  keyError: string | null
  /** The events address to remove at the service by hand, when the last change could not. */
  leftover: string | null
  dismissLeftover: () => void
  /** Resolves true when the server accepted the key. */
  connect: (pasted: PastedKey) => Promise<boolean>
  disconnect: () => void
  checkNow: () => void
  /** Resolves true when the server accepted the address. */
  saveSite: (siteAddress: string) => Promise<boolean>
}

type Runner = Pick<ConnectionActions, "pending" | "error" | "keyError" | "leftover" | "dismissLeftover"> & {
  run: (action: PendingAction, request: () => Promise<Connection>) => Promise<boolean>
}

/** Runs one change at a time and keeps what came of it. */
function useRunner(apply: (answer: Connection) => void): Runner {
  const [pending, setPending] = useState<PendingAction | null>(null)
  const [failure, setFailure] = useState<{ action: PendingAction; message: string } | null>(null)
  const [leftover, setLeftover] = useState<string | null>(null)

  const run = async (action: PendingAction, request: () => Promise<Connection>): Promise<boolean> => {
    setPending(action)
    setFailure(null)
    setLeftover(null)
    try {
      const answer = await request()
      setLeftover(answer.leftover === true ? answer.eventsUrl : null)
      apply(answer)
      return true
    } catch (err) {
      setFailure({ action, message: err instanceof Error ? err.message : "The request did not work. Try again." })
      return false
    } finally {
      setPending(null)
    }
  }

  const message = failure?.message ?? null
  const ofKey = failure?.action === "connect"
  return {
    pending,
    error: ofKey ? null : message,
    keyError: ofKey ? message : null,
    leftover,
    dismissLeftover: () => setLeftover(null),
    run,
  }
}

/** The changes a person can make to one integration's connection. */
export function useConnectionActions(integration: string, apply: (answer: Connection) => void): ConnectionActions {
  const client = useStudioClient()
  const { run, ...state } = useRunner(apply)
  return {
    ...state,
    connect: (pasted) => run("connect", () => connectKey(client, integration, pasted)),
    disconnect: () => void run("disconnect", () => disconnect(client, integration)),
    checkNow: () => void run("check", () => checkNow(client, integration)),
    saveSite: (siteAddress) => run("site", () => saveSiteAddress(client, integration, siteAddress)),
  }
}
