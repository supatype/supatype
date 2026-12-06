"use client"

import React from "react"
import {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  Checkbox,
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
  Table,
  TBody,
  Td,
  Text,
  Textarea,
  TextLink,
  Th,
  THead,
  Tr,
} from "@supatype/ui"

/** The type of a part: any component that takes the props the default part takes. */
type Part<T extends React.ElementType> = React.ComponentType<React.ComponentProps<T>>

/**
 * The type of a part an input hands a `ref` to: it has to forward it, so a plain function
 * component, which cannot take one, does not fit.
 */
type RefPart<T extends React.ElementType, E extends Element> = React.ForwardRefExoticComponent<React.ComponentPropsWithoutRef<T> & React.RefAttributes<E>>

/**
 * The fixed list of basic parts every input and table draws with: controls, text, pictures, surfaces and table
 * parts. Neither imports a part: each reads this list from the context, so an app that passes its own set changes
 * all of them at once. A
 * part that is handed a `ref` (Input, Button, FieldFrame, FileInput) has to forward it.
 */
export interface AutoParts {
  Avatar: Part<typeof Avatar>
  Badge: Part<typeof Badge>
  Button: RefPart<typeof Button, HTMLButtonElement>
  ButtonLink: Part<typeof ButtonLink>
  Card: Part<typeof Card>
  Checkbox: Part<typeof Checkbox>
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
  Table: Part<typeof Table>
  TBody: Part<typeof TBody>
  Td: Part<typeof Td>
  Text: Part<typeof Text>
  Textarea: Part<typeof Textarea>
  TextLink: Part<typeof TextLink>
  Th: Part<typeof Th>
  THead: Part<typeof THead>
  Tr: Part<typeof Tr>
}

/** The set the inputs and tables draw with when no provider says otherwise: the `@supatype/ui` parts. */
export const defaultAutoParts: AutoParts = {
  Avatar,
  Badge,
  Button,
  ButtonLink,
  Card,
  Checkbox,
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
  Table,
  TBody,
  Td,
  Text,
  Textarea,
  TextLink,
  Th,
  THead,
  Tr,
}

const AutoPartsContext = React.createContext<AutoParts>(defaultAutoParts)

export interface AutoPartsProviderProps {
  /** The parts to use in place of the defaults. Any part left out stays the default. */
  parts: Partial<AutoParts>
  children: React.ReactNode
}

/** Gives every input and table below it another set of basic parts. Pass a module-level object, not a literal in a render. */
export function AutoPartsProvider({ parts, children }: AutoPartsProviderProps): React.ReactElement {
  const merged = React.useMemo<AutoParts>(() => ({ ...defaultAutoParts, ...parts }), [parts])
  return <AutoPartsContext.Provider value={merged}>{children}</AutoPartsContext.Provider>
}

/** The parts the inputs and tables below this point draw with. */
export function useAutoParts(): AutoParts {
  return React.useContext(AutoPartsContext)
}
