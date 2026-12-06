import React from "react"
import * as Ui from "@supatype/ui"
import type { AutoParts } from "../../src/auto/parts.js"

/**
 * The default parts, each marked with a `data-part` attribute naming it. The marked part is the
 * real one, so an input behaves as it does by default, and a test can say which part drew an element.
 */

type Props<T extends React.ElementType> = React.ComponentPropsWithoutRef<T>

const MarkedAvatar = (p: Props<typeof Ui.Avatar>): React.ReactElement => <Ui.Avatar {...p} data-part="Avatar" />
const MarkedBadge = (p: Props<typeof Ui.Badge>): React.ReactElement => <Ui.Badge {...p} data-part="Badge" />
const MarkedButton = React.forwardRef<HTMLButtonElement, Props<typeof Ui.Button>>((p, ref) => <Ui.Button {...p} ref={ref} data-part="Button" />)
const MarkedButtonLink = (p: Props<typeof Ui.ButtonLink>): React.ReactElement => <Ui.ButtonLink {...p} data-part="ButtonLink" />
const MarkedCard = React.forwardRef<HTMLDivElement, Props<typeof Ui.Card>>((p, ref) => <Ui.Card {...p} ref={ref} data-part="Card" />)
const MarkedCodeBlock = (p: Props<typeof Ui.CodeBlock>): React.ReactElement => <Ui.CodeBlock {...p} data-part="CodeBlock" />
const MarkedDisclosureButton = (p: Props<typeof Ui.DisclosureButton>): React.ReactElement => <Ui.DisclosureButton {...p} data-part="DisclosureButton" />
const MarkedDropZone = (p: Props<typeof Ui.DropZone>): React.ReactElement => <Ui.DropZone {...p} data-part="DropZone" />
const MarkedFieldFrame = React.forwardRef<HTMLDivElement, Props<typeof Ui.FieldFrame>>((p, ref) => <Ui.FieldFrame {...p} ref={ref} data-part="FieldFrame" />)
const MarkedFileInput = React.forwardRef<HTMLInputElement, Props<typeof Ui.FileInput>>((p, ref) => <Ui.FileInput {...p} ref={ref} data-part="FileInput" />)
const MarkedIconButton = React.forwardRef<HTMLButtonElement, Props<typeof Ui.IconButton>>((p, ref) => <Ui.IconButton {...p} ref={ref} data-part="IconButton" />)
const MarkedInput = React.forwardRef<HTMLInputElement, Props<typeof Ui.Input>>((p, ref) => <Ui.Input {...p} ref={ref} data-part="Input" />)
const MarkedImage = React.forwardRef<HTMLImageElement, Props<typeof Ui.Image>>((p, ref) => <Ui.Image {...p} ref={ref} data-part="Image" />)
const MarkedLabel = (p: Props<typeof Ui.Label>): React.ReactElement => <Ui.Label {...p} data-part="Label" />
const MarkedListButton = (p: Props<typeof Ui.ListButton>): React.ReactElement => <Ui.ListButton {...p} data-part="ListButton" />
const MarkedModal = (p: Props<typeof Ui.Modal>): React.ReactElement => <Ui.Modal {...p} data-part="Modal" />
const MarkedPopover = React.forwardRef<HTMLDivElement, Props<typeof Ui.Popover>>((p, ref) => <Ui.Popover {...p} ref={ref} data-part="Popover" />)
const MarkedSelect = React.forwardRef<HTMLSelectElement, Props<typeof Ui.Select>>((p, ref) => <Ui.Select {...p} ref={ref} data-part="Select" />)
const MarkedSurface = (p: Props<typeof Ui.Surface>): React.ReactElement => <Ui.Surface {...p} data-part="Surface" />
const MarkedSwitch = (p: Props<typeof Ui.Switch>): React.ReactElement => <Ui.Switch {...p} data-part="Switch" />
const MarkedText = (p: Props<typeof Ui.Text>): React.ReactElement => <Ui.Text {...p} data-part="Text" />
const MarkedTextarea = React.forwardRef<HTMLTextAreaElement, Props<typeof Ui.Textarea>>((p, ref) => <Ui.Textarea {...p} ref={ref} data-part="Textarea" />)
const MarkedTextLink = (p: Props<typeof Ui.TextLink>): React.ReactElement => <Ui.TextLink {...p} data-part="TextLink" />

const MarkedCheckbox = (p: Props<typeof Ui.Checkbox>): React.ReactElement => <Ui.Checkbox {...p} data-part="Checkbox" />
const MarkedTable = (p: Props<typeof Ui.Table>): React.ReactElement => <Ui.Table {...p} data-part="Table" />
const MarkedTBody = (p: Props<typeof Ui.TBody>): React.ReactElement => <Ui.TBody {...p} data-part="TBody" />
const MarkedTd = (p: Props<typeof Ui.Td>): React.ReactElement => <Ui.Td {...p} data-part="Td" />
const MarkedTh = (p: Props<typeof Ui.Th>): React.ReactElement => <Ui.Th {...p} data-part="Th" />
const MarkedTHead = (p: Props<typeof Ui.THead>): React.ReactElement => <Ui.THead {...p} data-part="THead" />
const MarkedTr = (p: Props<typeof Ui.Tr>): React.ReactElement => <Ui.Tr {...p} data-part="Tr" />

const MarkedWithheldValue = (p: Props<typeof Ui.WithheldValue>): React.ReactElement => <Ui.WithheldValue {...p} data-part="WithheldValue" />

export const markedParts: AutoParts = {
  Avatar: MarkedAvatar,
  Badge: MarkedBadge,
  Button: MarkedButton,
  ButtonLink: MarkedButtonLink,
  Card: MarkedCard,
  Checkbox: MarkedCheckbox,
  CodeBlock: MarkedCodeBlock,
  DisclosureButton: MarkedDisclosureButton,
  DropZone: MarkedDropZone,
  FieldFrame: MarkedFieldFrame,
  FileInput: MarkedFileInput,
  IconButton: MarkedIconButton,
  Image: MarkedImage,
  Input: MarkedInput,
  Label: MarkedLabel,
  ListButton: MarkedListButton,
  Modal: MarkedModal,
  Popover: MarkedPopover,
  Select: MarkedSelect,
  Surface: MarkedSurface,
  Switch: MarkedSwitch,
  Table: MarkedTable,
  TBody: MarkedTBody,
  Td: MarkedTd,
  Text: MarkedText,
  Textarea: MarkedTextarea,
  TextLink: MarkedTextLink,
  Th: MarkedTh,
  THead: MarkedTHead,
  Tr: MarkedTr,
  WithheldValue: MarkedWithheldValue,
}

