// @supatype/editor: the Lexical rich text editor for `RichText` fields. This entry imports Lexical,
// which is an optional peer: install it only in an app that mounts the editor. The document
// helpers, which do not need Lexical, are also at "@supatype/editor/document".

export { RichTextEditor, UNREADABLE_NOTICE } from "./RichTextEditor.js"
export type { EditorToolbar, EditorVariant, RichTextEditorProps } from "./RichTextEditor.js"
export { PortalRootProvider, usePortalRoot, type PortalRoot } from "./portal-root.js"
export { HoverBlockPlugin } from "./plugins/HoverBlockPlugin.js"
export type { InsertRequestHandler } from "./plugins/insert-request.js"
export { EDITOR_NODES, EDITOR_NODE_TYPES } from "./nodes.js"
export { EDITOR_THEME, type EditorThemeClasses } from "./theme.js"
export { isSafeImageSrc, type EditorImageAsset, type EditorImages, type ImagePickerProps } from "./images.js"
export { $createImageNode, $isImageNode, ImageNode, type ImagePayload, type SerializedImageNode } from "./nodes/ImageNode.js"
export { $createEmbedNode, $isEmbedNode, EmbedNode, type EmbedPayload } from "./nodes/EmbedNode.js"
export { $createSupatypeBlockNode, $isSupatypeBlockNode, SupatypeBlockNode } from "./nodes/SupatypeBlockNode.js"
export type { BlockEntry, EditorBlockPreview, EditorBlockType, OnSelectBlock, RenderBlock, RenderBlockArgs, RenderBlockFields, SelectedBlockNode } from "./block-types.js"
export { OPEN_BLOCK_POPOVER_COMMAND, OPEN_EMBED_DIALOG_COMMAND, OPEN_IMAGE_DIALOG_COMMAND } from "./dialog-commands.js"
export { EMBED_PROVIDERS, type EmbedProvider, type SerializedEmbedNode } from "@supatype/types/lexical"
export {
  DefaultBlockIcon,
  defaultEditorParts,
  AnchoredPopover,
  useOutsidePress,
  type PopoverShellProps,
  type BlockIconProps,
  type ActionButtonProps,
  type DialogProps,
  type DragHandleProps,
  type EditorParts,
  type FloatingToolbarProps,
  type FrameProps,
  type MenuItemProps,
  type MenuProps,
  type PopoverProps,
  type TextInputProps,
  type ToolbarProps,
  type ToolButtonProps,
} from "./parts.js"
export { emptyRichTextDocument, nodeTypesOf, normalizeRichTextDefault, richTextIsEmpty, stringToRichTextDocument } from "./document.js"
export type { SerializedEditorState, SerializedLexicalNode, SerializedSupatypeBlockNode } from "@supatype/types/lexical"
