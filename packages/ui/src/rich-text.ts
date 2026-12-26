// @supatype/ui/rich-text: the rich text editor, kept at its old address.
//
// The editor moved to @supatype/editor. This entry re-exports it so an app importing from here keeps
// working, and will be removed in a later minor version.

import { RichTextEditor as Editor, type RichTextEditorProps as EditorProps } from "@supatype/editor"

/** @deprecated Import `RichTextEditor` from `@supatype/editor`. This re-export will be removed in a later minor version. */
export const RichTextEditor = Editor

/** @deprecated Import `RichTextEditorProps` from `@supatype/editor`. This re-export will be removed in a later minor version. */
export type RichTextEditorProps = EditorProps
