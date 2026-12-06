import React from "react"
import { type FieldInputProps, inputId } from "./contract.js"
import { useInputParts } from "./parts.js"
import { lazyEditor } from "./editors/lazy.js"
import type { RichTextEditorProps } from "./editors/types.js"
import { documentOfText, isPlainDocument, plainTextOf } from "./lib/rich-text-plain.js"
import { Root } from "./field-parts.js"

const richTextEditor = lazyEditor<React.ComponentType<RichTextEditorProps>>(
  async () => (await import("./editors/rich-text-editor.js")).RichTextEditor,
  {
    key: "lexical",
    problem: "The rich text input could not load Lexical, so it shows a plain text box",
    install: "lexical @lexical/react @lexical/rich-text @lexical/list @lexical/link @lexical/selection",
  },
)

/**
 * The box a rich text field shows while its editor loads and when it is not installed. A document
 * with formatting is shown as its text and left read only, so typing in it cannot flatten it.
 */
function PlainRichText({ id, label, value, onChange, readOnly, placeholder, className }: RichTextEditorProps): React.ReactElement {
  const { Textarea } = useInputParts()
  return (
    <Textarea
      id={id}
      aria-label={label}
      rows={8}
      placeholder={placeholder}
      className={className}
      value={plainTextOf(value)}
      readOnly={readOnly || !isPlainDocument(value)}
      onChange={(e) => { onChange(documentOfText(e.target.value)) }}
    />
  )
}

/** Formatted text, edited with Lexical when it is installed and with a plain text box when it is not. */
export function RichTextInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, localePlaceholder, className, classNames } = props
  const { editor: Editor } = richTextEditor.useEditor()
  const editorProps: RichTextEditorProps = {
    id: inputId(config),
    label: config.label,
    value,
    onChange,
    readOnly,
    placeholder: localePlaceholder ?? "Write something…",
    className: classNames?.control,
    buttonClassName: classNames?.button,
  }
  return (
    <Root className={className}>
      {Editor === null ? <PlainRichText {...editorProps} /> : <Editor {...editorProps} />}
    </Root>
  )
}
