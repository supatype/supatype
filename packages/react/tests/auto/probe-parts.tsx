import React from "react"
import type { InputParts } from "../../src/auto/inputs/parts.js"

/**
 * A set of parts that are not the default ones: each draws a `div` (a ref it is handed goes unused) carrying its own name in
 * `data-swapped`, with its children, and nothing else. An input drawn with this set that still
 * holds a button, a text box, a select or a text area drew that control itself instead of through a part.
 */

interface Slot {
  children?: React.ReactNode
}

function probe(name: string): (props: Slot) => React.ReactElement {
  return ({ children }) => <div data-swapped={name}>{children}</div>
}

export const probeParts: InputParts = {
  Avatar: probe("Avatar"),
  Badge: probe("Badge"),
  Button: probe("Button"),
  ButtonLink: probe("ButtonLink"),
  Card: probe("Card"),
  CodeBlock: probe("CodeBlock"),
  DisclosureButton: probe("DisclosureButton"),
  DropZone: probe("DropZone"),
  FieldFrame: probe("FieldFrame"),
  FileInput: probe("FileInput"),
  IconButton: probe("IconButton"),
  Input: probe("Input"),
  ListButton: probe("ListButton"),
  Modal: probe("Modal"),
  Popover: probe("Popover"),
  Select: probe("Select"),
  Switch: probe("Switch"),
  Textarea: probe("Textarea"),
  TextLink: probe("TextLink"),
}
