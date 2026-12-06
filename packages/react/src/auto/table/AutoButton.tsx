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

/** The answer of a write or a call: what came back, or why it was refused. */
interface Outcome {
  data: unknown
  error: SupatypeError | null
}

/** What a running action shows the button: whether it is busy, why it was refused, and how to start it. */
interface Running {
  loading: boolean
  error: SupatypeError | null
  start: () => Promise<void>
}

/** Starts `run` unless one is under way, and hands what it answered to `onDone` when it was not refused. */
function useRun(loading: boolean, error: SupatypeError | null, run: () => Promise<Outcome>, onDone: AutoButtonProps["onDone"]): Running {
  const start = async (): Promise<void> => {
    if (loading) return
    const result = await run()
    if (result.error === null) onDone?.(result.data)
  }
  return { loading, error, start }
}

function useMutationAction(action: MutationAction, onDone: AutoButtonProps["onDone"]): Running {
  const { mutate, loading, error } = useMutation(action.table, action.operation)
  return useRun(loading, error, () => mutate(action.data, action.options), onDone)
}

function useFunctionAction(action: FunctionAction, onDone: AutoButtonProps["onDone"]): Running {
  const { invoke, loading, error } = useFunction(action.name)
  return useRun(loading, error, () => invoke(action.body, action.options), onDone)
}

/** The button, and beside it the reason when it was refused, in one frame so a set of parts can lay them out together. */
function ActionButton({ running, props }: { running: Running; props: AutoButtonProps }): React.ReactElement {
  const { Button, Surface } = useAutoParts()
  return (
    <Surface className="inline-flex flex-col items-start gap-1">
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
    </Surface>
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
 * refused. `className` reaches the button, and the message sits under it in the same frame.
 */
export function AutoButton(props: AutoButtonProps): React.ReactElement {
  const { action } = props
  return action.kind === "mutation" ? <MutationButton {...props} action={action} /> : <FunctionButton {...props} action={action} />
}
