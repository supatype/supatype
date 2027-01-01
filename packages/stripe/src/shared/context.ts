/** What the functions worker tells a handler about the call, as far as this package reads it. */
export interface FunctionContext {
  readonly url: string
  readonly anonKey: string
  readonly serviceRoleKey?: string
  readonly env: Env
}

export type Env = Readonly<Record<string, string | undefined>>

/** A row, or a part of one, whose columns are checked where they are read. */
export type Row = Readonly<Record<string, unknown>>
