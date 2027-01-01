// A stand-in for the `hooks/_supatype/hooks.ts` that the CLI generates into a project. The build leaves
// this import in place, so the project's own copy is what runs. It exists for typecheck and tests, and
// declares only what the package's handlers read.
import type { FunctionContext, Row } from "../shared/context.js"

export type PreviousRows = () => Promise<{ rows: Row[]; truncated: boolean }>

export type BeforeChangeContext = FunctionContext &
  (
    | { readonly operation: "insert"; readonly rows: Row[] }
    | {
        readonly operation: "update"
        readonly patch: Row
        readonly filter: string
        readonly previous?: PreviousRows
      }
  )

/** The server does not send rows and old rows to an after-hook in every setup, so both may be missing. */
export type AfterChangeContext = FunctionContext &
  (
    | { readonly operation: "insert"; readonly rows?: Row[] }
    | { readonly operation: "update"; readonly rows?: Row[]; readonly old?: Row[] }
  )

/** What the starter is written against: in a project this is typed by the table it names. */
export type AfterChange<Table extends "stripe_payments"> = (
  ctx: FunctionContext & {
    readonly table?: Table
    readonly operation: "insert" | "update"
    readonly rows: { readonly id: string; readonly imported: boolean }[]
  },
) => Promise<void>

export type BeforeDeleteContext = FunctionContext & {
  readonly operation: "delete"
  readonly filter: string
  readonly previous?: PreviousRows
}

export type BeforeChangeVerdict =
  | Record<string, never>
  | { readonly rows: Row[] }
  | { readonly patch: Row }
  | { readonly reject: string }

export type BeforeDeleteVerdict = Record<string, never> | { readonly reject: string }

export interface HookHandlers {
  readonly beforeChange?: (ctx: BeforeChangeContext) => Promise<BeforeChangeVerdict>
  readonly afterChange?: ((ctx: AfterChangeContext) => Promise<void>) | AfterChange<"stripe_payments">
  readonly beforeDelete?: (ctx: BeforeDeleteContext) => Promise<BeforeDeleteVerdict>
}

export function hooks<H extends HookHandlers>(handlers: H): H {
  return handlers
}
