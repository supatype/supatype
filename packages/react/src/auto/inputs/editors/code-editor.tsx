import React, { useEffect, useRef, useState } from "react"
import { EditorView, basicSetup } from "codemirror"
import { Compartment, EditorState, type Extension } from "@codemirror/state"
import { useInputParts } from "../parts.js"
import { reportMissingEditor } from "./lazy.js"
import type { CodeEditorProps, CodeLanguage } from "./types.js"

/**
 * The CodeMirror editor. Nothing outside this file imports CodeMirror, and this file is reached
 * only through a dynamic import, so an app that draws no code, JSON or XML field never loads it.
 * The editor takes the colour of the text around it rather than a theme of its own.
 */
const editorTheme = EditorView.theme({
  "&": {
    backgroundColor: "transparent",
    color: "inherit",
    fontSize: "0.8125rem",
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace",
  },
  ".cm-scroller": { overflowY: "auto" },
  ".cm-content": { padding: "12px 16px", caretColor: "currentColor" },
  ".cm-cursor": { borderLeftColor: "currentColor" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, currentColor 6%, transparent)" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "inherit",
    opacity: "0.6",
    borderRight: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
    fontSize: "0.7rem",
    minWidth: "2.5rem",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 4px" },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
})

/** Each language's own package, loaded when a field of that language is drawn. */
const LANGUAGES: Record<CodeLanguage, { load: () => Promise<Extension>; install: string }> = {
  json: { load: async () => (await import("@codemirror/lang-json")).json(), install: "@codemirror/lang-json" },
  sql: { load: async () => (await import("@codemirror/lang-sql")).sql(), install: "@codemirror/lang-sql" },
  xml: { load: async () => (await import("@codemirror/lang-xml")).xml(), install: "@codemirror/lang-xml" },
  html: { load: async () => (await import("@codemirror/lang-xml")).xml(), install: "@codemirror/lang-xml" },
}

/** The highlighter for `language`, or none when there is no such language or its package is not installed. */
async function highlighter(language: CodeLanguage | undefined): Promise<Extension> {
  if (language === undefined) return []
  const { load, install } = LANGUAGES[language]
  try {
    return await load()
  } catch (cause) {
    reportMissingEditor({ key: install, problem: `The ${language} highlighter could not be loaded, so ${language} is shown as plain text`, install }, cause)
    return []
  }
}

/** The latest change and blur handlers, read when an edit or a blur happens. */
interface EditorListeners {
  onChange: React.RefObject<((value: string) => void) | undefined>
  onBlur: React.RefObject<((value: string) => void) | undefined>
}

function editorExtensions(props: { readOnly: boolean; label: string }, language: Compartment, listeners: EditorListeners): Extension[] {
  return [
    basicSetup,
    editorTheme,
    language.of([]),
    EditorView.contentAttributes.of({ "aria-label": props.label }),
    EditorView.editable.of(!props.readOnly),
    EditorState.readOnly.of(props.readOnly),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) listeners.onChange.current?.(update.state.doc.toString())
    }),
    EditorView.domEventHandlers({ blur: (_, view) => { listeners.onBlur.current?.(view.state.doc.toString()) } }),
  ]
}

/** Puts `value` into the editor when the parent changes it (a form reset, a locale switch). */
function useSyncedDoc(viewRef: React.RefObject<EditorView | null>, value: string, emitted: React.MutableRefObject<string | null>): void {
  useEffect(() => {
    const view = viewRef.current
    // What the editor itself just handed the form is already in it.
    const own = emitted.current
    emitted.current = null
    if (!view || value === own) return
    const current = view.state.doc.toString()
    if (current !== value) view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
  }, [viewRef, value])
}

/** Loads the language's highlighter into the running editor, once it has arrived. */
function useLanguage(viewRef: React.RefObject<EditorView | null>, compartment: Compartment, language: CodeLanguage | undefined): void {
  useEffect(() => {
    let current = true
    void highlighter(language).then((extension) => {
      if (current) viewRef.current?.dispatch({ effects: compartment.reconfigure(extension) })
    })
    return () => { current = false }
  }, [viewRef, compartment, language])
}

function CodeMirrorEditor(props: CodeEditorProps): React.ReactElement {
  const { id, label, value, language, readOnly, onChange, onBlur, className } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const [compartment] = useState(() => new Compartment())
  const onChangeRef = useRef(onChange)
  const onBlurRef = useRef(onBlur)
  const emittedRef = useRef<string | null>(null)
  useEffect(() => { onChangeRef.current = (text) => { emittedRef.current = text; onChange?.(text) } }, [onChange])
  useEffect(() => { onBlurRef.current = onBlur }, [onBlur])

  // Mounted once: the editor owns its own state.
  useEffect(() => {
    if (!containerRef.current) return
    const extensions = editorExtensions({ readOnly, label }, compartment, { onChange: onChangeRef, onBlur: onBlurRef })
    const view = new EditorView({ state: EditorState.create({ doc: value, extensions }), parent: containerRef.current })
    viewRef.current = view
    return () => { view.destroy(); viewRef.current = null }
  }, [])
  useSyncedDoc(viewRef, value, emittedRef)
  useLanguage(viewRef, compartment, language)

  return <div ref={containerRef} id={id} className={className} style={{ minHeight: "180px" }} />
}

/** The editor as a form field: in a field's frame, whose focus ring lights while the editor has focus. */
export function FramedCodeEditor(props: CodeEditorProps): React.ReactElement {
  const { FieldFrame } = useInputParts()
  return (
    <FieldFrame className="block overflow-hidden p-0">
      <CodeMirrorEditor {...props} />
    </FieldFrame>
  )
}
