import { createContext } from "react"

/**
 * How many levels of blocks the widget being drawn sits inside: 0 outside any, 1 inside a top-level
 * blocks field's block, and so on. A blocks field, or a rich text field with blocks, is one level.
 */
export const BlockDepthContext = createContext(0)

/**
 * Whether the block a list is drawn inside is selected. A nested list offers its appender only then
 * (or when it is empty), so an unselected block reads as the page does, with no buttons in it.
 */
export const ParentSelectedContext = createContext(false)
