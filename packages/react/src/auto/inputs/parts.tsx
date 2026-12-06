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
  Image,
  Input,
  Label,
  ListButton,
  Modal,
  Popover,
  Select,
  Surface,
  Switch,
  Text,
  Textarea,
  TextLink,
} from "@supatype/ui"

/** The type of a part: any component that takes the props the default part takes. */
type Part<T extends React.ElementType> = React.ComponentType<React.ComponentProps<T>>

/**
 * The type of a part an input hands a `ref` to: it has to forward it, so a plain function
 * component, which cannot take one, does not fit.
 */
type RefPart<T extends React.ElementType, E extends Element> = React.ForwardRefExoticComponent<React.ComponentPropsWithoutRef<T> & React.RefAttributes<E>>

/**
 * The fixed list of basic parts every input draws with: controls, text, pictures and surfaces. An input never imports a part: it reads
 * this list from the context, so an app that passes its own set changes every input at once. A
 * part that is handed a `ref` (Input, Button, FieldFrame, FileInput) has to forward it.
 */
export interface InputParts {
  Avatar: Part<typeof Avatar>
  Badge: Part<typeof Badge>
  Button: RefPart<typeof Button, HTMLButtonElement>
  ButtonLink: Part<typeof ButtonLink>
  Card: Part<typeof Card>
  CodeBlock: Part<typeof CodeBlock>
  DisclosureButton: Part<typeof DisclosureButton>
  DropZone: Part<typeof DropZone>
  FieldFrame: RefPart<typeof FieldFrame, HTMLDivElement>
  FileInput: RefPart<typeof FileInput, HTMLInputElement>
  IconButton: Part<typeof IconButton>
  Image: Part<typeof Image>
  Input: RefPart<typeof Input, HTMLInputElement>
  Label: Part<typeof Label>
  ListButton: Part<typeof ListButton>
  Modal: Part<typeof Modal>
  Popover: Part<typeof Popover>
  Select: Part<typeof Select>
  Surface: Part<typeof Surface>
  Switch: Part<typeof Switch>
  Text: Part<typeof Text>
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
  Image,
  Input,
  Label,
  ListButton,
  Modal,
  Popover,
  Select,
  Surface,
  Switch,
  Text,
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
