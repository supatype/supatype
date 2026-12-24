"use client"

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react"
import { createPortal, flushSync } from "react-dom"
import { RICHTEXT_ATTRIBUTES, RICHTEXT_EVENTS, type SlotDetail } from "@supatype/client/bindings"
import { resolveBlockData, richTextTree, type LocalizedRichTextContent, type RichTextContent, type RichTextOptions } from "@supatype/common/richtext"
import { slotNode, toReactNode, type RichTextBlocks } from "./richtext-nodes.js"

/** What `<RichText field>` hands the editable version. */
export interface RichTextFieldProps extends RichTextOptions {
  content: RichTextContent | LocalizedRichTextContent
  className?: string | undefined
  as: "div" | "article" | "section" | "aside" | "main"
  blocks?: RichTextBlocks | undefined
  /** The column the document is read from, for the editor to find. */
  field: string
}

type Slots = ReadonlyMap<string, SlotDetail>

/** A layout effect where there is a DOM; the server has none to lay out and warns if asked. */
const useDomEffect = typeof document === "undefined" ? useEffect : useLayoutEffect

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** A slot event's detail, or null when it is not the shape the contract promises. */
function slotDetailOf(event: Event): SlotDetail | null {
  const detail: unknown = "detail" in event ? event.detail : null
  if (!isRecord(detail) || typeof detail["key"] !== "string" || !(detail["element"] instanceof HTMLElement)) return null
  const block = detail["block"]
  if (!isRecord(block) || typeof block["type"] !== "string" || !isRecord(block["data"])) return null
  return { key: detail["key"], element: detail["element"], block: { type: block["type"], data: block["data"] } }
}

function slotKeyOf(event: Event): string | null {
  const detail: unknown = "detail" in event ? event.detail : null
  return isRecord(detail) && typeof detail["key"] === "string" ? detail["key"] : null
}

type SetSlots = (update: (previous: Slots) => Slots) => void

/** The editor's four events on one element, each as a state change. Returns what removes them. */
function listen(el: HTMLElement, setClaimed: (claimed: boolean) => void, setSlots: SetSlots): () => void {
  const onRelease = (): void => {
    // The editor drew into this element, so React's own children are gone and the editor's are not.
    el.replaceChildren()
    setSlots(() => new Map())
    setClaimed(false)
  }
  // Committed at once, so a release that follows never finds React still owning the children.
  const onClaim = (): void => flushSync(() => setClaimed(true))
  const onSlot = (event: Event): void => {
    const detail = slotDetailOf(event)
    if (detail !== null) setSlots((previous) => new Map(previous).set(detail.key, detail))
  }
  const onSlotGone = (event: Event): void => {
    const key = slotKeyOf(event)
    if (key !== null) setSlots((previous) => new Map([...previous].filter(([k]) => k !== key)))
  }
  const listeners: ReadonlyArray<readonly [string, (event: Event) => void]> = [
    [RICHTEXT_EVENTS.claim, onClaim],
    [RICHTEXT_EVENTS.release, onRelease],
    [RICHTEXT_EVENTS.slot, onSlot],
    [RICHTEXT_EVENTS.slotGone, onSlotGone],
  ]
  for (const [name, listener] of listeners) el.addEventListener(name, listener)
  return () => {
    for (const [name, listener] of listeners) el.removeEventListener(name, listener)
  }
}

/** The editor's requests, as state: whether it owns the element, and the slots it asked for. */
function useClaim(ref: { current: HTMLElement | null }): { claimed: boolean; slots: Slots } {
  const [claimed, setClaimed] = useState(false)
  const [slots, setSlots] = useState<Slots>(new Map())
  useDomEffect(() => (ref.current === null ? undefined : listen(ref.current, setClaimed, setSlots)), [ref])
  return { claimed, slots }
}

/** Tells the editor the children are gone, once React has committed that. */
function useReady(ref: { current: HTMLElement | null }, claimed: boolean): void {
  useDomEffect(() => {
    if (claimed) ref.current?.dispatchEvent(new CustomEvent(RICHTEXT_EVENTS.ready))
  }, [ref, claimed])
}

/** Each block the editor asked for, drawn by the site's own component into the editor's slot element. */
function slotPortals(slots: Slots, blocks: RichTextBlocks | undefined, options: RichTextOptions): ReactNode[] {
  return [...slots.values()].map(({ key, element, block }) => {
    const data = resolveBlockData(block.data, options)
    return createPortal(slotNode({ block, data }, blocks), element, key)
  })
}

/**
 * An editable rich text field. At rest it prints what `<RichText>` prints, with the attributes the
 * visual editor finds it by. When the editor claims it the element is emptied and left to the
 * editor; the blocks inside the document are still drawn by the site's own components, through portals.
 */
export function RichTextField(props: RichTextFieldProps): ReactElement {
  const { content, className, as: Tag, blocks, field, ...options } = props
  const ref = useRef<HTMLElement | null>(null)
  // A callback ref: the tag is one of several element types, and a ref object is typed to one.
  const setElement = (el: HTMLElement | null): void => {
    ref.current = el
  }
  const { claimed, slots } = useClaim(ref)
  useReady(ref, claimed)
  const marks = { "data-supatype-field": field, [RICHTEXT_ATTRIBUTES.mount]: "" }
  const tree = claimed ? [] : richTextTree(content, options)
  const nodeOptions = { blocks, marked: true }
  return (
    <Tag ref={setElement} {...marks} {...(className !== undefined && { className })}>
      {tree.map((child, index) => toReactNode(child, index, nodeOptions))}
      {claimed && slotPortals(slots, blocks, options)}
    </Tag>
  )
}
