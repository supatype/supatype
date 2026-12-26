import React from "react"
import type { LazyEditor } from "./lazy.js"
import type { CodeEditorProps, RichTextEditorProps } from "./types.js"

/**
 * The optional editors an app switches on: CodeMirror for the code, JSON and XML inputs and Lexical
 * for rich text. The one value of this type is `editors` from `@supatype/react/auto/editors`, passed
 * to `AutoPartsProvider`. Nothing reachable from `@supatype/react/auto` imports an editor package,
 * so an app that does not pass it builds without them and gets plain text boxes.
 */
export interface AutoEditors {
  code: LazyEditor<React.ComponentType<CodeEditorProps>>
  richText: LazyEditor<React.ComponentType<RichTextEditorProps>>
}

export const AutoEditorsContext = React.createContext<AutoEditors | undefined>(undefined)

/**
 * The storage bucket rich text images go in, from `AutoForm`'s `imageBucket`. Undefined offers no
 * image: a form only uploads where the app said it may.
 */
export const RichTextImageBucketContext = React.createContext<string | undefined>(undefined)

/**
 * The other sites a rich text image may be linked from, from `AutoForm`'s `imageHosts`. Undefined
 * offers no link box.
 */
export const RichTextImageHostsContext = React.createContext<readonly string[] | undefined>(undefined)

/** The editors the app passed to the provider above this point, or undefined when it passed none. */
export function useAutoEditors(): AutoEditors | undefined {
  return React.useContext(AutoEditorsContext)
}
