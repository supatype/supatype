import React, { useCallback, useContext, useMemo, useRef } from "react"
import { createPortal } from "react-dom"
import type { SupatypeClient } from "@supatype/client"
import {
  DefaultBlockIcon,
  RichTextEditor,
  useDismissOnOutsidePress,
  type EditorImageAsset,
  type EditorImages,
  type EditorBlockType,
  type BlockIconProps,
  type EditorParts,
  type PopoverProps,
  type RenderBlockFields,
  type EditorThemeClasses,
  type SerializedEditorState,
} from "@supatype/editor"
import type { WidgetProps } from "./FieldWidget.js"
import { AdminClientContext } from "../hooks/useAdminClient.js"
import { AdminConfigContext } from "../hooks/useAdminConfig.js"
import { storagePublicUrl, type StorageRef } from "../lib/storage-ref.js"
import { BucketPickerModal } from "./ImageWidget.js"
import { BlockFieldList, blockWithField, plainBlockType } from "./BlockFieldList.js"
import { BlockDepthContext } from "./block-depth.js"
import { offeredBlockTypes } from "../lib/block-tree.js"
import { blockTypesOf } from "./BlocksWidget.js"
import { Icon, hasIcon } from "../components/icons.js"
import type { BlockTypeConfig, FieldConfig } from "../config.js"
import { uploadToBucket } from "./use-field-upload.js"
import { Button, Card, IconButton, Input, ListButton, Modal, Popover } from "../components/ui.js"
import { cn } from "../lib/utils.js"

/**
 * The classes Lexical puts on what it renders. Utility classes, so the document's type scale lives
 * with the design system rather than in a stylesheet of its own.
 */
const EDITOR_THEME: EditorThemeClasses = {
  heading: { h1: "mt-2 mb-1 text-[1.6rem] font-bold", h2: "mt-2 mb-1 text-[1.3rem] font-semibold", h3: "mt-2 mb-1 text-[1.1rem] font-semibold" },
  text: { bold: "font-bold", italic: "italic", underline: "underline", strikethrough: "line-through", underlineStrikethrough: "underline line-through" },
  list: { ul: "my-1 list-disc pl-6", ol: "my-1 list-decimal pl-6", listitem: "my-0.5" },
  link: "cursor-pointer text-primary underline",
  paragraph: "my-1",
  quote: "my-1 border-l-2 border-border pl-3 text-muted-foreground",
  hr: "my-3 border-0 border-t-2 border-border",
  hrSelected: "outline outline-2 outline-primary",
  code: "my-1 block overflow-x-auto whitespace-pre rounded-md border border-border bg-muted px-3 py-2 font-mono text-sm",
  table: "my-2 table-fixed border-collapse",
  tableCell: "min-w-16 border border-border px-2 py-1 align-top text-left [&>p]:my-0",
  tableCellHeader: "bg-muted font-semibold",
  tableCellSelected: "outline outline-2 -outline-offset-2 outline-primary",
  imageBlock: "my-2",
  image: "block h-auto max-w-full rounded-md",
  imageSelected: "outline outline-2 outline-offset-2 outline-primary",
  embed: "my-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-muted-foreground [overflow-wrap:anywhere] [&>strong]:text-foreground",
  embedSelected: "outline outline-2 outline-offset-2 outline-primary",
  embedCaption: "mt-1 text-xs italic",
}

/** A block type's icon: Studio's own for a name it knows, so a block reads as in BlocksWidget; the editor's otherwise. */
function StudioBlockIcon({ name }: BlockIconProps): React.ReactElement {
  return hasIcon(name) ? <Icon name={name} size={14} /> : <DefaultBlockIcon name={name} />
}

/** The panel a block's fields open in: Studio's popover, fixed under the block's card and dismissed like a dialog. */
function BlockPopover({ label, anchor, onClose, children }: PopoverProps): React.ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  useDismissOnOutsidePress(ref, anchor, onClose)
  const box = anchor.getBoundingClientRect()
  return createPortal(
    <div ref={ref} onKeyDown={(e) => { if (e.key === "Escape") onClose() }}>
      <Popover
        role="dialog"
        aria-label={label}
        className="fixed right-auto top-auto z-50 max-h-[70vh] w-[min(28rem,90vw)] overflow-y-auto"
        style={{ top: box.bottom + 8, left: Math.max(8, box.left) }}
      >
        {children}
      </Popover>
    </div>,
    document.body,
  )
}

/** The editor drawn with Studio's own primitives, so it reads as part of Studio. */
const STUDIO_PARTS: Partial<EditorParts> = {
  Frame: ({ children }) => <Card className="overflow-hidden rounded-md bg-background">{children}</Card>,
  Toolbar: ({ children, ...props }) => (
    <div role="toolbar" className="flex flex-wrap items-center gap-0.5 border-b border-border bg-secondary px-1.5 py-1" {...props}>{children}</div>
  ),
  ToolbarDivider: () => <span aria-hidden="true" className="mx-1 h-4 w-px bg-border" />,
  ToolButton: ({ label, children, ...props }) => (
    <IconButton label={label} className="w-auto min-w-7 px-1.5 text-xs font-semibold text-foreground" {...props}>{children}</IconButton>
  ),
  Surface: ({ children }) => <div className="relative">{children}</div>,
  Placeholder: ({ children }) => <div className="pointer-events-none absolute left-9 top-2.5 select-none text-[0.9rem] text-muted-foreground">{children}</div>,
  Notice: ({ children }) => <div role="status" className="border-b border-border bg-secondary px-3 py-2 text-xs text-muted-foreground">{children}</div>,
  ActionButton: ({ variant, children, ...props }) => <Button type="button" variant={variant} {...props}>{children}</Button>,
  TextInput: (props) => <Input type="text" {...props} />,
  Dialog: ({ label, onClose, children }) => (
    <Modal label={label} onClose={onClose}><div className="flex flex-col gap-3 overflow-y-auto p-5">{children}</div></Modal>
  ),
  Popover: BlockPopover,
  BlockIcon: StudioBlockIcon,
  Menu: ({ children, ...props }) => <Popover className="static w-64 max-h-72 overflow-y-auto" {...props}>{children}</Popover>,
  MenuItem: ({ selected, children, ...props }) => (
    <ListButton selected={selected} tabIndex={-1} {...(props.role === "option" && { "aria-selected": selected })} {...props}>{children}</ListButton>
  ),
}

/** The bucket rich text images go in when `admin.richText.imageBucket` names none: the image field's own default. */
export const DEFAULT_RICH_TEXT_IMAGE_BUCKET = "images"

function assetOf(client: SupatypeClient, ref: StorageRef): EditorImageAsset {
  return { src: storagePublicUrl(client, ref), bucket: ref.bucket, path: ref.path }
}

/**
 * The editor's images: uploaded the way an image field uploads, into the project's rich text bucket
 * under the field's name, and picked with the image field's own bucket picker. None without a client.
 */
function useEditorImages(field: string): EditorImages | undefined {
  const client = useContext(AdminClientContext)
  const bucket = useContext(AdminConfigContext)?.richText?.imageBucket ?? DEFAULT_RICH_TEXT_IMAGE_BUCKET
  return useMemo(() => {
    if (client === null) return undefined
    return {
      upload: async (file: File) => assetOf(client, await uploadToBucket(client, { field, bucket }, file)),
      Picker: ({ onPick, onClose }) => (
        <BucketPickerModal bucket={bucket} onSelect={(ref) => { onPick(assetOf(client, ref)) }} onClose={onClose} />
      ),
    }
  }, [client, bucket, field])
}

/** What the editor is told about a block type: its name, label, icon name (drawn by `StudioBlockIcon`) and preview hint. */
function editorBlockTypes(blockTypes: readonly BlockTypeConfig[]): EditorBlockType[] {
  return blockTypes.map(({ name, label, icon, preview }) => ({
    name,
    label,
    ...(icon !== undefined && { icon }),
    ...(preview !== undefined && { preview }),
  }))
}

/**
 * Draws a block's fields in the popover with the field list BlocksWidget uses. A localised field is
 * edited for the current locale, unless the document is itself one locale's (`plain`), where block
 * fields are plain values (D4). The fields sit one level of blocks below the editor, at `depth`.
 */
function useBlockFieldsRenderer(
  blockTypes: readonly BlockTypeConfig[],
  field: { plain: boolean; readOnly: boolean; currentLocale: string; defaultLocale: string; depth: number },
): RenderBlockFields {
  const { plain, readOnly, currentLocale, defaultLocale, depth } = field
  return useCallback((block, onChange) => {
    const found = blockTypes.find((bt) => bt.name === block.type)
    if (found === undefined) return null
    const blockType = plain ? plainBlockType(found) : found
    const configOf = (name: string): FieldConfig | undefined => blockType.fields.find((f) => f.name === name)
    return (
      <BlockDepthContext.Provider value={depth}>
        <BlockFieldList
          block={block}
          blockType={blockType}
          field={{ readOnly, currentLocale, defaultLocale }}
          onField={(name, value) => { onChange(blockWithField(block, { name, config: configOf(name), locale: currentLocale }, value)) }}
        />
      </BlockDepthContext.Provider>
    )
  }, [blockTypes, plain, readOnly, currentLocale, defaultLocale, depth])
}

/** A `RichText` field: the shared editor, drawn with Studio's parts and type scale. */
export function RichTextWidget({ config, value, onChange, readOnly, localePlaceholder, currentLocale = "en", defaultLocale = "en" }: WidgetProps): React.ReactElement {
  const handleChange = useCallback((document: SerializedEditorState) => { onChange(document) }, [onChange])
  const images = useEditorImages(config.name)
  const richText = useContext(AdminConfigContext)?.richText
  const embedProviders = richText?.embeds
  const imageHosts = richText?.imageHosts
  const blockTypes = useMemo(() => blockTypesOf(config.options), [config.options])
  // A rich text field with blocks is one level of blocks, as a blocks field is (D5).
  const depth = useContext(BlockDepthContext) + 1
  const renderBlockFields = useBlockFieldsRenderer(blockTypes, { plain: config.localized, readOnly, currentLocale, defaultLocale, depth })
  const editorTypes = useMemo(() => editorBlockTypes(offeredBlockTypes([...blockTypes], depth)), [blockTypes, depth])
  return (
    <RichTextEditor
      value={value}
      onChange={handleChange}
      editable={!readOnly}
      documentKey={config.name}
      contentEditableId={`field-${config.name}`}
      label={config.label}
      placeholder={localePlaceholder ?? "Write something…"}
      contentClassName={cn("min-h-40 py-2.5 pr-3 text-[0.9rem] leading-relaxed text-foreground outline-none", readOnly ? "cursor-default bg-secondary pl-3" : "pl-9")}
      parts={STUDIO_PARTS}
      theme={EDITOR_THEME}
      {...(images !== undefined && { images })}
      {...(embedProviders !== undefined && { embedProviders })}
      {...(imageHosts !== undefined && { imageHosts })}
      {...(blockTypes.length > 0 && { blockTypes: editorTypes, renderBlockFields, locale: currentLocale })}
    />
  )
}
