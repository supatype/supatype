import { MARKER_ATTRIBUTES } from "@supatype/client/bindings"

/** The attributes that mark a container of blocks, to spread onto its element. */
export interface BlocksProps {
  "data-supatype-blocks": string
}

/** The attributes that mark one rendered block, to spread onto its element. */
export interface BlockProps {
  "data-supatype-block": string
  "data-supatype-block-of": string
  "data-supatype-block-type"?: string
}

/**
 * Mark the element that holds a block field's blocks, so the visual editor can find them.
 *
 * @example
 * ```tsx
 * <main {...blocksProps("sections")}>
 *   {page.sections.map((block, i) => <Section key={i} block={block} index={i} />)}
 * </main>
 * ```
 */
export function blocksProps(field: string): BlocksProps {
  return { [MARKER_ATTRIBUTES.blocks]: field }
}

/**
 * Mark one rendered block: `index` is its position in the container, and a container inside a block
 * gives the path its own indexes. `type` is the label the editor shows on it.
 *
 * @example
 * ```tsx
 * <section {...blockProps("sections", i, block.type)}>...</section>
 * ```
 */
export function blockProps(field: string, index: number, type?: string): BlockProps {
  return {
    [MARKER_ATTRIBUTES.block]: String(index),
    [MARKER_ATTRIBUTES.blockOf]: field,
    ...(type !== undefined && { [MARKER_ATTRIBUTES.blockType]: type }),
  }
}
