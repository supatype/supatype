// @supatype/ui: Shared component library

export { cn } from "./cn.js"

export { Button, buttonClass } from "./Button.js"
export type { ButtonLook, ButtonProps, ButtonSize, ButtonVariant } from "./Button.js"

export { IconButton } from "./IconButton.js"
export type { IconButtonProps } from "./IconButton.js"

export { ButtonLink, TextLink } from "./Link.js"
export type { ButtonLinkProps, TextLinkAnchorProps, TextLinkButtonProps, TextLinkProps, TextLinkTone } from "./Link.js"

export { ListButton } from "./ListButton.js"
export type { ListButtonProps } from "./ListButton.js"

export { DisclosureButton } from "./DisclosureButton.js"
export type { DisclosureButtonProps } from "./DisclosureButton.js"

export { Switch } from "./Switch.js"
export type { SwitchProps } from "./Switch.js"

export { Input } from "./Input.js"
export type { InputProps } from "./Input.js"

export { Select } from "./Select.js"
export type { SelectProps } from "./Select.js"

export { Textarea } from "./Textarea.js"
export type { TextareaProps } from "./Textarea.js"

export { Checkbox } from "./Checkbox.js"
export type { CheckboxProps } from "./Checkbox.js"

export { Table, THead, TBody, Tr, Th, Td } from "./Table.js"
export type { TableProps, TableSectionProps, TrProps, ThProps, TdProps } from "./Table.js"

export { FieldFrame } from "./FieldFrame.js"
export type { FieldFrameProps } from "./FieldFrame.js"

export { FileInput } from "./FileInput.js"
export type { FileInputProps } from "./FileInput.js"

export { Card } from "./Card.js"
export type { CardProps } from "./Card.js"

export { Popover } from "./Popover.js"
export type { PopoverProps } from "./Popover.js"

export { Text } from "./Text.js"
export type { TextProps, TextTone } from "./Text.js"

export { Label } from "./Label.js"
export type { LabelProps } from "./Label.js"

export { Image } from "./Image.js"

export { Surface } from "./Surface.js"
export type { SurfaceEdge, SurfaceProps, SurfaceTone } from "./Surface.js"

export { DropZone } from "./DropZone.js"
export type { DropZoneProps } from "./DropZone.js"

export { Modal } from "./Modal.js"
export type { ModalProps } from "./Modal.js"

export { Avatar } from "./Avatar.js"
export type { AvatarProps } from "./Avatar.js"

export { CodeBlock } from "./CodeBlock.js"

export { Badge } from "./Badge.js"
export type { BadgeProps } from "./Badge.js"

export { WithheldValue } from "./WithheldValue.js"
export type { WithheldAccess, WithheldValueProps } from "./WithheldValue.js"

export { Skeleton } from "./Skeleton.js"

export { ThemeProvider, useTheme } from "./ThemeProvider.js"

// The rich text document helpers moved to @supatype/editor. They are re-exported from its
// Lexical-free "@supatype/editor/document" entry, so this entry still never imports Lexical.
import {
  emptyRichTextDocument as emptyDocument,
  normalizeRichTextDefault as normalizeDefault,
  richTextIsEmpty as isEmpty,
  stringToRichTextDocument as documentOfString,
} from "@supatype/editor/document"
import type { SerializedEditorState as EditorState, SerializedLexicalNode as LexicalNode } from "@supatype/types/lexical"

/** @deprecated Import `emptyRichTextDocument` from `@supatype/editor/document`. This re-export will be removed in a later minor version. */
export const emptyRichTextDocument = emptyDocument
/** @deprecated Import `normalizeRichTextDefault` from `@supatype/editor/document`. This re-export will be removed in a later minor version. */
export const normalizeRichTextDefault = normalizeDefault
/** @deprecated Import `richTextIsEmpty` from `@supatype/editor/document`. This re-export will be removed in a later minor version. */
export const richTextIsEmpty = isEmpty
/** @deprecated Import `stringToRichTextDocument` from `@supatype/editor/document`. This re-export will be removed in a later minor version. */
export const stringToRichTextDocument = documentOfString
/** @deprecated Import `SerializedEditorState` from `@supatype/editor/document`. This re-export will be removed in a later minor version. */
export type SerializedEditorState = EditorState
/** @deprecated Import `SerializedLexicalNode` from `@supatype/editor/document`. This re-export will be removed in a later minor version. */
export type SerializedLexicalNode = LexicalNode
