import React from "react"
import { type FieldInputProps, inputId } from "./contract.js"
import { useAutoParts } from "../parts.js"
import { RichTextImageBucketContext, RichTextImageHostsContext, useAutoEditors } from "./editors/context.js"
import { useLoadedEditor } from "./editors/lazy.js"
import { RICH_TEXT_NEEDS } from "./editors/needs.js"
import type { RichTextEditorProps } from "./editors/types.js"
import { documentOfText, isPlainDocument, plainTextOf } from "../lib/rich-text-plain.js"
import { Root } from "../root.js"

/**
 * The box a rich text field shows while its editor loads, when it is not installed, and when no editors were passed. A document
 * with formatting is shown as its text and left read only, so typing in it cannot flatten it.
 */
function PlainRichText({ id, label, value, onChange, readOnly, placeholder, className }: RichTextEditorProps): React.ReactElement {
  const { Textarea } = useAutoParts()
  return (
    <Textarea
      id={id}
      aria-label={label}
      label={label}
      labelHidden
      rows={8}
      placeholder={placeholder}
      className={className}
      value={plainTextOf(value)}
      readOnly={readOnly || !isPlainDocument(value)}
      onChange={(e) => { onChange(documentOfText(e.target.value)) }}
    />
  )
}

/** Formatted text, edited with Lexical when the app passed the editors and installed Lexical, and with a plain text box when not. */
export function RichTextInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, localePlaceholder, className, classNames } = props
  const Editor = useLoadedEditor(useAutoEditors()?.richText, RICH_TEXT_NEEDS)
  const imageBucket = React.useContext(RichTextImageBucketContext)
  const imageHosts = React.useContext(RichTextImageHostsContext)
  const editorProps: RichTextEditorProps = {
    id: inputId(config),
    label: config.label,
    value,
    onChange,
    readOnly,
    placeholder: localePlaceholder ?? "Write something…",
    className: classNames?.control,
    buttonClassName: classNames?.button,
    imageBucket,
    imageDirectory: config.name,
    imageHosts,
  }
  return (
    <Root className={className}>
      {Editor === null ? <PlainRichText {...editorProps} /> : <Editor {...editorProps} />}
    </Root>
  )
}
