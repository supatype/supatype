import { createContext, useContext } from "react"

/**
 * How many levels of blocks the widget being drawn sits inside: 0 outside any, 1 inside a top-level
 * blocks field's block, and so on. A blocks field, or a rich text field with blocks, is one level.
 */
export const BlockDepthContext = createContext(0)

/**
 * Whether the block a list is drawn inside is selected. A nested list offers its appender only then
 * (or when it is empty), so an unselected block reads as the page does, with no buttons in it.
 */
/** The names of the blocks (and rich text fields) the widget being drawn sits inside, outermost first. */
export const BlockPathContext = createContext<readonly string[]>([])

export const ParentSelectedContext = createContext(false)

/**
 * The record field the outermost list of blocks belongs to. A nested list's own field is one of a
 * block's, so this is how it names the record field it sits in.
 */
export const RecordFieldContext = createContext<string | undefined>(undefined)

/** The record field a widget named `own` sits in: itself when nothing is around it. */
export function useRecordField(own: string): string {
  return useContext(RecordFieldContext) ?? own
}
