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
  WithheldValue,
} from "@supatype/ui"
import { AutoEditorsContext, type AutoEditors, useAutoEditors } from "./inputs/editors/context.js"

/**
 * The class joiner every input and table uses where a built-in class meets one a caller passes. It
 * resolves a conflict in the caller's favour (`gap-6` replaces `gap-2`), so it comes from here with
 * the parts, and nothing else imports `@supatype/ui`.
 */
export { cn } from "@supatype/ui"

/** How a padlock reads: certain, or "hidden, or empty". The one declaration of it. */
export type WithheldAccess = React.ComponentProps<typeof WithheldValue>["access"]

/** The type of a part: any component that takes the props the default part takes. */
type Part<T extends React.ElementType> = React.ComponentType<React.ComponentProps<T>>

/**
 * The type of a part an input hands a `ref` to: it has to forward it, so a plain function
 * component, which cannot take one, does not fit.
 */
type RefPart<T extends React.ElementType, E extends Element> = React.ForwardRefExoticComponent<React.ComponentPropsWithoutRef<T> & React.RefAttributes<E>>

/**
 * The fixed list of basic parts every input and table draws with: controls, text, pictures,
 * surfaces and table parts. Nothing else imports a part. Each reads this list from the context, so
 * an app that passes its own set changes all of them at once.
 *
 * What a part has to do:
 * - A part that is handed a `ref` (Button, FieldFrame, FileInput, Input) has to forward it.
 * - `Text` and `Surface` have to honour `as` (the element they draw) and `role`. A table and its
 *   pager use `Surface` for the pager and `Text` for messages, and a screen reader hears the role.
 * - `Select` is handed native `<option>` elements as its children, one for each choice, and has to
 *   draw them: a filter and a select input put their choices there, and a part that renders its own
 *   list from some other prop would show none.
 * - `Input`, `Textarea` and `Select` are handed the field's `label`, with `labelHidden` set because
 *   the label is already drawn above the input, and the field's `prefix` and `suffix` to draw
 *   beside the box. A part that draws its own label leaves it out when `labelHidden` is set.
 * - `Button` may be handed an `icon` to draw before its text.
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
  WithheldValue: Part<typeof WithheldValue>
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
  WithheldValue,
}

const AutoPartsContext = React.createContext<AutoParts>(defaultAutoParts)

export interface AutoPartsProviderProps {
  /** The parts to use in place of the defaults. Any part left out stays the default. With no `parts` at all, the parts of the provider above stay. */
  parts?: Partial<AutoParts>
  /** The optional editors: `editors` from `@supatype/react/auto/editors`. Left out, the provider above's stay; with none, the code, JSON, XML and rich text inputs draw plain text boxes. */
  editors?: AutoEditors
  children: React.ReactNode
}

/** Gives every input and table below it another set of basic parts and, when given, the optional editors. Pass module-level objects, not literals in a render. */
export function AutoPartsProvider({ parts, editors, children }: AutoPartsProviderProps): React.ReactElement {
  const inherited = useAutoEditors()
  const above = React.useContext(AutoPartsContext)
  const merged = React.useMemo<AutoParts>(() => (parts === undefined ? above : { ...defaultAutoParts, ...parts }), [parts, above])
  return (
    <AutoPartsContext.Provider value={merged}>
      <AutoEditorsContext.Provider value={editors ?? inherited}>{children}</AutoEditorsContext.Provider>
    </AutoPartsContext.Provider>
  )
}

/** The parts the inputs and tables below this point draw with. */
export function useAutoParts(): AutoParts {
  return React.useContext(AutoPartsContext)
}
