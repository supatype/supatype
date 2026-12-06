"use client"

import React from "react"
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  CodeBlock,
  DisclosureButton,
  DropZone,
  FieldFrame,
  FileInput,
  IconButton,
  Input,
  ListButton,
  Modal,
  Popover,
  Select,
  Switch,
  Textarea,
  TextLink,
} from "@supatype/ui"

/** The type of a part: any component that takes the props the default part takes. */
type Part<T extends React.ElementType> = React.ComponentType<React.ComponentProps<T>>

/**
 * The fixed list of basic parts every input draws with. An input never imports a part: it reads
 * this list from the context, so an app that passes its own set changes every input at once. A
 * part that is handed a `ref` (Input, Button, FieldFrame, FileInput) has to forward it.
 */
export interface InputParts {
  Avatar: Part<typeof Avatar>
  Badge: Part<typeof Badge>
  Button: Part<typeof Button>
  ButtonLink: Part<typeof ButtonLink>
  Card: Part<typeof Card>
  CodeBlock: Part<typeof CodeBlock>
  DisclosureButton: Part<typeof DisclosureButton>
  DropZone: Part<typeof DropZone>
  FieldFrame: Part<typeof FieldFrame>
  FileInput: Part<typeof FileInput>
  IconButton: Part<typeof IconButton>
  Input: Part<typeof Input>
  ListButton: Part<typeof ListButton>
  Modal: Part<typeof Modal>
  Popover: Part<typeof Popover>
  Select: Part<typeof Select>
  Switch: Part<typeof Switch>
  Textarea: Part<typeof Textarea>
  TextLink: Part<typeof TextLink>
}

/** The set the inputs draw with when no provider says otherwise: the `@supatype/ui` parts. */
export const defaultInputParts: InputParts = {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  CodeBlock,
  DisclosureButton,
  DropZone,
  FieldFrame,
  FileInput,
  IconButton,
  Input,
  ListButton,
  Modal,
  Popover,
  Select,
  Switch,
  Textarea,
  TextLink,
}

const InputPartsContext = React.createContext<InputParts>(defaultInputParts)

export interface InputPartsProviderProps {
  /** The parts to use in place of the defaults. Any part left out stays the default. */
  parts: Partial<InputParts>
  children: React.ReactNode
}

/** Gives every input below it another set of basic parts. Pass a module-level object, not a literal in a render. */
export function InputPartsProvider({ parts, children }: InputPartsProviderProps): React.ReactElement {
  const merged = React.useMemo<InputParts>(() => ({ ...defaultInputParts, ...parts }), [parts])
  return <InputPartsContext.Provider value={merged}>{children}</InputPartsContext.Provider>
}

/** The parts the inputs below this point draw with. */
export function useInputParts(): InputParts {
  return React.useContext(InputPartsContext)
}
