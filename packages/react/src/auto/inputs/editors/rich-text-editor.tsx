import React, { useCallback, useContext, useMemo } from "react"
import {
  RichTextEditor as Editor,
  type EditorImageAsset,
  type EditorImages,
  type EditorParts,
  type EditorThemeClasses,
  type SerializedEditorState,
} from "@supatype/editor"
import { SupatypeContext } from "../../../context.js"
import { cn, useAutoParts, type AutoParts } from "../../parts.js"
import { BucketPickerModal } from "../BucketPicker.js"
import { uploadToBucket } from "../hooks/use-field-upload.js"
import type { StorageHolder, StorageRef } from "../../lib/storage-ref.js"
import type { RichTextEditorProps } from "./types.js"

/**
 * The rich text input's editor: `@supatype/editor`, drawn with the app's auto parts. Nothing outside
 * this file imports the editor, and this file is reached only through a dynamic import, so an app
 * that draws no rich text field never loads it or Lexical.
 */

/** The classes Lexical puts on what it renders: utility classes, so the type scale is the app's own to override. */
const EDITOR_THEME: EditorThemeClasses = {
  heading: { h1: "mt-2 mb-1 text-[1.6rem] font-bold", h2: "mt-2 mb-1 text-[1.3rem] font-semibold", h3: "mt-2 mb-1 text-[1.1rem] font-semibold" },
  text: { bold: "font-bold", italic: "italic", underline: "underline", strikethrough: "line-through", underlineStrikethrough: "underline line-through" },
  list: { ul: "my-1 list-disc pl-6", ol: "my-1 list-decimal pl-6", listitem: "my-0.5" },
  link: "cursor-pointer underline",
  paragraph: "my-1",
  quote: "my-1 border-l-2 pl-3 opacity-80",
  hr: "my-3 border-0 border-t-2",
  hrSelected: "outline outline-2 outline-current",
  code: "my-1 block overflow-x-auto whitespace-pre rounded border px-3 py-2 font-mono text-sm",
  table: "my-2 table-fixed border-collapse",
  tableCell: "min-w-16 border px-2 py-1 align-top text-left [&>p]:my-0",
  tableCellHeader: "font-semibold",
  tableCellSelected: "outline outline-2 -outline-offset-2 outline-current",
  imageBlock: "my-2",
  image: "block h-auto max-w-full rounded",
  imageSelected: "outline outline-2 outline-offset-2 outline-current",
  embed: "my-2 rounded border px-3 py-2 text-sm opacity-80 [overflow-wrap:anywhere]",
  embedSelected: "outline outline-2 outline-offset-2 outline-current",
  embedCaption: "mt-1 text-xs italic",
}

/** The editor's chrome from the auto parts, so an app that swaps a part sees it in the editor too. */
function editorParts(parts: AutoParts, buttonClassName: string | undefined): Partial<EditorParts> {
  const { Button, Card, IconButton, Input, ListButton, Modal, Surface, Text } = parts
  return {
    Frame: ({ className, children }) => <Card padding="none" className={cn("overflow-hidden rounded-md", className)}>{children}</Card>,
    Toolbar: ({ children, ...props }) => (
      <Surface tone="raised" edge="bottom" role="toolbar" className="flex flex-wrap items-center gap-0.5 px-1.5 py-1" {...props}>{children}</Surface>
    ),
    ToolbarDivider: () => <Surface as="span" edge="left" aria-hidden="true" className="mx-1 h-4" />,
    ToolButton: ({ label, children, ...props }) => (
      <IconButton label={label} className={cn("w-auto min-w-7 px-1.5 text-xs font-semibold", buttonClassName)} {...props}>{children}</IconButton>
    ),
    AppendButton: ({ label, children, ...props }) => (
      <IconButton label={label} className={cn("w-auto px-1.5 text-xs", buttonClassName)} {...props}>{children}</IconButton>
    ),
    Surface: ({ children }) => <div className="relative">{children}</div>,
    Placeholder: ({ children }) => <Text as="div" tone="muted" className="pointer-events-none absolute left-9 top-2.5 select-none text-[0.9rem]">{children}</Text>,
    Notice: ({ children }) => <Surface tone="raised" edge="bottom" role="status" className="px-3 py-2 text-xs">{children}</Surface>,
    ActionButton: ({ variant, children, ...props }) => <Button type="button" variant={variant} size="sm" {...props}>{children}</Button>,
    TextInput: ({ "aria-label": label, ...props }) => <Input type="text" label={label} labelHidden aria-label={label} {...props} />,
    Dialog: ({ label, onClose, children }) => <Modal label={label} onClose={onClose}><div className="flex flex-col gap-3 p-5">{children}</div></Modal>,
    Menu: ({ children, ...props }) => <Card padding="none" className="flex w-64 max-h-72 flex-col overflow-y-auto p-1 shadow-lg" {...props}>{children}</Card>,
    MenuItem: ({ selected, children, ...props }) => (
      <ListButton selected={selected} tabIndex={-1} {...(props.role === "option" && { "aria-selected": selected })} {...props}>{children}</ListButton>
    ),
  }
}

function assetOf(client: StorageHolder, ref: StorageRef): EditorImageAsset {
  return { src: client.storage.from(ref.bucket).getPublicUrl(ref.path).data.publicUrl, bucket: ref.bucket, path: ref.path }
}

/**
 * The editor's images: uploaded the way an image field uploads, into `bucket` under the field's
 * name, as the signed-in person, and picked with the image field's bucket picker. None without a
 * bucket or a client.
 */
function useEditorImages(bucket: string | undefined, directory: string): EditorImages | undefined {
  const client = useContext(SupatypeContext)
  return useMemo(() => {
    if (client === null || bucket === undefined) return undefined
    return {
      upload: async (file: File) => assetOf(client, await uploadToBucket(client, { directory, bucket }, file)),
      Picker: ({ onPick, onClose }) => (
        <BucketPickerModal bucket={bucket} onSelect={(ref) => { onPick(assetOf(client, ref)) }} onClose={onClose} />
      ),
    }
  }, [client, bucket, directory])
}

export function RichTextEditor(props: RichTextEditorProps): React.ReactElement {
  const { id, label, value, onChange, readOnly, placeholder, className, buttonClassName, imageBucket, imageDirectory, imageHosts } = props
  const autoParts = useAutoParts()
  const parts = useMemo(() => editorParts(autoParts, buttonClassName), [autoParts, buttonClassName])
  const handleChange = useCallback((document: SerializedEditorState) => { onChange(document) }, [onChange])
  const images = useEditorImages(imageBucket, imageDirectory ?? "")
  return (
    <Editor
      value={value}
      onChange={handleChange}
      editable={!readOnly}
      documentKey={id}
      contentEditableId={id}
      label={label}
      placeholder={placeholder}
      className={className}
      contentClassName={cn("min-h-40 py-2.5 pr-3 text-[0.9rem] leading-relaxed outline-none", readOnly ? "cursor-default pl-3" : "pl-9")}
      parts={parts}
      theme={EDITOR_THEME}
      {...(images !== undefined && { images })}
      {...(imageHosts !== undefined && { imageHosts })}
    />
  )
}
