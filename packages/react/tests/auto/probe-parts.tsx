import React from "react"
import type { AutoParts } from "../../src/auto/parts.js"

/**
 * A set of parts that are not the default ones: each draws a `div` carrying its own name in
 * `data-swapped`, with its children, and nothing else. An input drawn with this set that still
 * holds a button, a text box, a select, a text area, a label, a picture or a link drew that
 * element itself instead of through a part.
 *
 * It keeps just enough of what a part is given for an input to work through it: an id, a role, a
 * tab stop and the click and key handlers. A part that takes a ref forwards it, to the `div`.
 */

interface Slot {
  children?: React.ReactNode
  id?: string | undefined
  role?: string | undefined
  tabIndex?: number | undefined
  onClick?: React.MouseEventHandler<HTMLElement> | undefined
  onKeyDown?: React.KeyboardEventHandler<HTMLElement> | undefined
}

function probe(name: string): (props: Slot) => React.ReactElement {
  return ({ children, id, role, tabIndex, onClick, onKeyDown }) => <div {...{ id, role, tabIndex, onClick, onKeyDown }} data-swapped={name}>{children}</div>
}

/**
 * A probe that takes a ref. The element is a `div` whatever the part stands for, so the ref is
 * handed to it through the string form of `createElement`, which does not tie it to a tag.
 */
function probeWithRef<E extends Element>(name: string): React.ForwardRefExoticComponent<Slot & React.RefAttributes<E>> {
  const tag: string = "div"
  return React.forwardRef<E, Slot>(({ children, id, role, tabIndex, onClick, onKeyDown }, ref) =>
    React.createElement(tag, { id, role, tabIndex: tabIndex ?? -1, onClick, onKeyDown, ref, "data-swapped": name }, children),
  )
}

/** A panel that keeps the one thing the inputs hand a Popover to do for them: take focus as it opens. */
function probePopover({ children, focusOnOpen }: Slot & { focusOnOpen?: React.RefObject<HTMLElement | null> | undefined }): React.ReactElement {
  React.useEffect(() => { focusOnOpen?.current?.focus() }, [focusOnOpen])
  return <div data-swapped="Popover">{children}</div>
}

/** What a swapped box was given: the text of its label, and the words it was asked to draw beside it. */
export interface BoxCall {
  part: "Input" | "Textarea" | "Select"
  label: string | undefined
  prefix: React.ReactNode
  suffix: React.ReactNode
}

interface BoxSlot extends Slot {
  label?: string | undefined
  prefix?: React.ReactNode
  suffix?: React.ReactNode
}

/** A box part that records the label, prefix and suffix it is given into `calls`. */
function recordingBox(part: "Textarea" | "Select", calls: BoxCall[]): (props: BoxSlot) => React.ReactElement {
  return ({ label, prefix, suffix, ...slot }) => {
    calls.push({ part, label, prefix, suffix })
    return probe(part)(slot)
  }
}

/** The probe set, with Input, Textarea and Select that record what they are given. A part that draws its own label would draw `label` here. */
export function recordingParts(calls: BoxCall[]): AutoParts {
  const Base = probeParts.Input
  const Input = React.forwardRef<HTMLInputElement, BoxSlot>(({ label, prefix, suffix, ...slot }, ref) => {
    calls.push({ part: "Input", label, prefix, suffix })
    return <Base {...slot} ref={ref} />
  })
  return { ...probeParts, Input, Textarea: recordingBox("Textarea", calls), Select: recordingBox("Select", calls) }
}

export const probeParts: AutoParts = {
  Avatar: probe("Avatar"),
  Badge: probe("Badge"),
  Button: probeWithRef<HTMLButtonElement>("Button"),
  ButtonLink: probe("ButtonLink"),
  Card: probe("Card"),
  Checkbox: probe("Checkbox"),
  CodeBlock: probe("CodeBlock"),
  DisclosureButton: probe("DisclosureButton"),
  DropZone: probe("DropZone"),
  FieldFrame: probeWithRef<HTMLDivElement>("FieldFrame"),
  FileInput: probeWithRef<HTMLInputElement>("FileInput"),
  IconButton: probe("IconButton"),
  Image: probe("Image"),
  Input: probeWithRef<HTMLInputElement>("Input"),
  Label: probe("Label"),
  ListButton: probe("ListButton"),
  Modal: probe("Modal"),
  Popover: probePopover,
  Select: probe("Select"),
  Surface: probe("Surface"),
  Switch: probe("Switch"),
  Table: probe("Table"),
  TBody: probe("TBody"),
  Td: probe("Td"),
  Text: probe("Text"),
  Textarea: probe("Textarea"),
  TextLink: probe("TextLink"),
  Th: probe("Th"),
  THead: probe("THead"),
  Tr: probe("Tr"),
  WithheldValue: probe("WithheldValue"),
}
