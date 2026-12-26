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
 * Mark the element that holds a block field's blocks, so the visual editor can find them. A list
 * nested in a block is marked the same way with the nested field's own name, which is how the editor
 * tells apart two blocks fields on one block type.
 *
 * @example
 * ```tsx
 * <main {...blocksProps("sections")}>
 *   {page.sections.map((block, i) => <Section key={i} block={block} index={i} />)}
 * </main>
 * // inside a Columns block that has `left` and `right` blocks fields
 * <div {...blocksProps("left")}>...</div>
 * <div {...blocksProps("right")}>...</div>
 * ```
 */
export function blocksProps(field: string): BlocksProps {
  return { [MARKER_ATTRIBUTES.blocks]: field }
}

/**
 * Mark one rendered block: `index` is its position in the list `field` names, and a block nested in
 * another is marked with the nested field's name (`blockProps("left", i)`), so the path to it names the field at each level. `type` is the label the editor shows on it.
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

/** The attribute that marks an element showing one plain text field, to spread onto it. */
export interface FieldProps {
  "data-supatype-field": string
}

/**
 * Mark the element that shows a plain text field, so a person can type in it on the page while
 * Galley edits it. Inside a block, `name` is the block's own field: the block around it gives the rest
 * of the path. The element should hold only that field's text.
 *
 * @example
 * ```tsx
 * <h1 {...fieldProps("title")}>{page.title}</h1>
 * // inside a hero block
 * <h2 {...fieldProps("heading")}>{block.data.heading}</h2>
 * ```
 */
export function fieldProps(name: string): FieldProps {
  return { [MARKER_ATTRIBUTES.field]: name }
}
