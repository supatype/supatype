"use client"

import React from "react"
import type { SupatypeError } from "@supatype/client"
import type { MutationOptions, MutationOperation } from "../../useMutation.js"
import { useMutation } from "../../useMutation.js"
import { useFunction, type FunctionCallOptions } from "../../useFunction.js"
import { useAutoParts } from "../parts.js"
import { FieldError } from "../field-error.js"

/** One write to a table: which table, what kind of write, and what to write or which rows to touch. */
export interface MutationAction {
  kind: "mutation"
  table: string
  operation: MutationOperation
  data?: Record<string, unknown> | Record<string, unknown>[] | undefined
  options?: MutationOptions | undefined
}

/** One call of a function, with an optional body. */
export interface FunctionAction {
  kind: "function"
  name: string
  body?: unknown
  options?: FunctionCallOptions | undefined
}

export interface AutoButtonProps {
  action: MutationAction | FunctionAction
  children: React.ReactNode
  /** Called when the action went through, with what the server answered. Not called when it was refused. */
  onDone?: ((data: unknown) => void) | undefined
  variant?: "primary" | "secondary" | "ghost" | "danger" | undefined
  /** Added to the button. */
  className?: string | undefined
  /** Added to the message that says why the action was refused. */
  errorClassName?: string | undefined
}

/** What a running action shows the button: whether it is busy, why it was refused, and how to start it. */
interface Running {
  loading: boolean
  error: SupatypeError | null
  start: () => Promise<void>
}

function useMutationAction(action: MutationAction, onDone: AutoButtonProps["onDone"]): Running {
  const { mutate, loading, error } = useMutation(action.table, action.operation)
  const start = async (): Promise<void> => {
    if (loading) return
    const result = await mutate(action.data, action.options)
    if (result.error === null) onDone?.(result.data)
  }
  return { loading, error, start }
}

function useFunctionAction(action: FunctionAction, onDone: AutoButtonProps["onDone"]): Running {
  const { invoke, loading, error } = useFunction(action.name)
  const start = async (): Promise<void> => {
    if (loading) return
    const result = await invoke(action.body, action.options)
    if (result.error === null) onDone?.(result.data)
  }
  return { loading, error, start }
}

function ActionButton({ running, props }: { running: Running; props: AutoButtonProps }): React.ReactElement {
  const { Button } = useAutoParts()
  return (
    <>
      <Button
        type="button"
        variant={props.variant ?? "secondary"}
        size="sm"
        disabled={running.loading}
        aria-busy={running.loading}
        onClick={() => { void running.start() }}
        className={props.className}
      >
        {props.children}
      </Button>
      {running.error !== null && <FieldError as="div" className={props.errorClassName}>{running.error.message}</FieldError>}
    </>
  )
}

function MutationButton(props: AutoButtonProps & { action: MutationAction }): React.ReactElement {
  return <ActionButton running={useMutationAction(props.action, props.onDone)} props={props} />
}

function FunctionButton(props: AutoButtonProps & { action: FunctionAction }): React.ReactElement {
  return <ActionButton running={useFunctionAction(props.action, props.onDone)} props={props} />
}

/**
 * A button that runs one mutation or one function call as the signed-in person. It is disabled
 * and marked busy while the call is in flight, and says why in the server's words when the call is
 * refused. `className` reaches the button; the message sits beside it.
 */
export function AutoButton(props: AutoButtonProps): React.ReactElement {
  const { action } = props
  return action.kind === "mutation" ? <MutationButton {...props} action={action} /> : <FunctionButton {...props} action={action} />
}
