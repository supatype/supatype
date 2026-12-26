import type { Block } from "./index.js"

/** One block of a pattern as stored: its type and its fields. */
export interface PatternBlock {
  type: string
  data: Record<string, unknown>
}

/**
 * A named run of blocks an editor can insert in one step, declared under `admin.patterns` in
 * `supatype.config.ts`.
 */
export interface PatternDefinition {
  /** Stable identifier, unique across the project's patterns. */
  name: string
  /** What the editor sees in the block picker. */
  label: string
  description?: string
  /**
   * The blocks fields it is offered on, each written `"Model.field"`. Left out, it is offered on
   * every blocks field whose block types include all of the pattern's.
   */
  fields?: string[]
  blocks: PatternBlock[]
}

/** The blocks a `Blocks<>` array, a single block type, or a union of them stands for. */
type BlockOf<T> = T extends readonly (infer B)[] ? B : T

/**
 * What a pattern may hold for a field. A translated field takes plain text, which fills the
 * project's default language only, or a map of language to text, which is used as given.
 */
type PatternValue<V> = V extends unknown ? (string extends keyof V ? V | V[string & keyof V] : V) : never

type PatternData<TData> = { [K in keyof TData]: PatternValue<TData[K]> }

/** One entry of a pattern for a block type, so `data` is checked against the fields that type declares. */
type PatternBlockOf<TBlock> = TBlock extends { type: infer TName extends string; data: infer TData }
  ? { type: TName; data: PatternData<TData> }
  : never

/** A pattern whose blocks are checked against `TBlocks`: a `Blocks<>` field's type (`Page["body"]`) or its block union. */
export type TypedPatternDefinition<TBlocks extends Block | readonly Block[]> = Omit<PatternDefinition, "blocks"> & {
  blocks: Array<PatternBlockOf<BlockOf<TBlocks>>>
}

/**
 * Declare a pattern with its blocks checked against the field they are for: a block type the field
 * does not allow, or a field the block does not declare, is a type error here rather than a refusal
 * at `supatype push`.
 *
 * ```ts
 * definePattern<Page["body"]>({
 *   name: "landing",
 *   label: "Landing page",
 *   blocks: [{ type: "hero", data: { heading: "Welcome" } }],
 * })
 * ```
 */
export function definePattern<TBlocks extends Block | readonly Block[]>(
  pattern: TypedPatternDefinition<TBlocks>,
): PatternDefinition {
  return pattern
}
