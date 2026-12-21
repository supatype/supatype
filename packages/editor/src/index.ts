// @supatype/editor: the Lexical rich text editor for `RichText` fields. This entry imports Lexical,
// which is an optional peer: install it only in an app that mounts the editor. The document
// helpers, which do not need Lexical, are also at "@supatype/editor/document".

export { RichTextEditor, UNREADABLE_NOTICE } from "./RichTextEditor.js"
export type { RichTextEditorProps } from "./RichTextEditor.js"
export { EDITOR_NODES, EDITOR_NODE_TYPES } from "./nodes.js"
export { EDITOR_THEME, type EditorThemeClasses } from "./theme.js"
export { isSafeImageSrc, type EditorImageAsset, type EditorImages, type ImagePickerProps } from "./images.js"
export { $createImageNode, $isImageNode, ImageNode, type ImagePayload, type SerializedImageNode } from "./nodes/ImageNode.js"
export { OPEN_IMAGE_DIALOG_COMMAND } from "./image-command.js"
export {
  defaultEditorParts,
  type ActionButtonProps,
  type DialogProps,
  type EditorParts,
  type FrameProps,
  type MenuItemProps,
  type MenuProps,
  type TextInputProps,
  type ToolbarProps,
  type ToolButtonProps,
} from "./parts.js"
export { emptyRichTextDocument, nodeTypesOf, normalizeRichTextDefault, richTextIsEmpty, stringToRichTextDocument } from "./document.js"
export type { SerializedEditorState, SerializedLexicalNode } from "@supatype/types/lexical"
