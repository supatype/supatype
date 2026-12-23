import React, { useId, useLayoutEffect, useRef } from "react"
import { MARKER_ATTRIBUTES } from "@supatype/client/bindings"
import type { BlockEntry } from "@supatype/editor"
import { fire, RICHTEXT_EVENTS } from "./mount-contract.js"

/** What a block's slot needs from the session that renders it. */
export interface SlotHooks {
  /** The mount element: slot events are dispatched on it, and block positions are read from it. */
  mount: HTMLElement
  /** The person pressed the block at this root child index. */
  onSelect(index: number): void
}

/** The index of the root child of `root` that holds `element`, or -1. A block node's position in the document. */
export function rootChildIndex(root: HTMLElement, element: Element): number {
  let child: Element = element
  while (child.parentElement !== null && child.parentElement !== root) child = child.parentElement
  return child.parentElement === root ? [...root.children].indexOf(child) : -1
}

/**
 * A block in the document, as an empty element the site fills with its own component. It tells the
 * mount when it appears, changes and goes, and marks where it sits so Studio can address it.
 */
export function PageBlockSlot({ block, hooks }: { block: BlockEntry; hooks: SlotHooks }): React.ReactElement {
  const key = useId()
  const ref = useRef<HTMLDivElement>(null)
  const { mount } = hooks
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    element.setAttribute(MARKER_ATTRIBUTES.node, String(rootChildIndex(mount, element)))
    fire(mount, RICHTEXT_EVENTS.slot, { key, element, block: { type: block.type, data: block.data } })
  }, [key, block, mount])
  useLayoutEffect(() => () => fire(mount, RICHTEXT_EVENTS.slotGone, { key }), [key, mount])
  const press = (): void => {
    const index = ref.current === null ? -1 : rootChildIndex(mount, ref.current)
    if (index >= 0) hooks.onSelect(index)
  }
  return <div ref={ref} data-supatype-slot={key} data-supatype-block-type={block.type} contentEditable={false} onClick={press} />
}
