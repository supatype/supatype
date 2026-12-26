import { type FieldInputProps, inputId, invalidProps } from "../contract.js"

/** The languages the code editors highlight. A name outside this list is plain text. */
export type CodeLanguage = "json" | "xml" | "sql" | "html"

/** What every text editor the code, JSON and XML inputs draw with is given: the real one or the plain box. */
export interface CodeEditorProps {
  id: string
  /** The accessible name of the editing area. */
  label: string
  value: string
  language: CodeLanguage | undefined
  readOnly: boolean
  /** Called on every edit with the whole text. */
  onChange?: ((text: string) => void) | undefined
  /** Called when focus leaves the editor, with the whole text. */
  onBlur?: ((text: string) => void) | undefined
  className?: string | undefined
  invalid?: boolean | undefined
  describedBy?: string | undefined
}

/** What the code, JSON and XML inputs give their editor alike: its id, name, access, and how a refused value is announced. */
export function editorFieldProps(props: Pick<FieldInputProps, "config" | "readOnly" | "error" | "helpId" | "classNames">): Pick<CodeEditorProps, "id" | "label" | "readOnly" | "className" | "invalid" | "describedBy"> {
  const { config, readOnly, classNames } = props
  return { id: inputId(config), label: config.label, readOnly, className: classNames?.control, invalid: props.error !== undefined, describedBy: invalidProps(props)["aria-describedby"] }
}

/** The language the code input highlights for a stored `lang`, case ignored. */
export function languageOf(lang: string): CodeLanguage | undefined {
  const name = lang.toLowerCase()
  return name === "sql" || name === "json" || name === "xml" || name === "html" ? name : undefined
}

/** What the rich text editor, the real one or the plain box, is given. */
export interface RichTextEditorProps {
  id: string
  /** The accessible name of the editing area. */
  label: string
  /** A saved document: the editor state as JSON, or nothing. */
  value: unknown
  onChange: (document: unknown) => void
  readOnly: boolean
  placeholder: string
  className?: string | undefined
  /** Added to each toolbar button. */
  buttonClassName?: string | undefined
  /** The bucket images are uploaded to and picked from. Without it the editor offers no image. */
  imageBucket?: string | undefined
  /** The folder in the bucket uploads go in: the field's name, as an image field uses. */
  imageDirectory?: string | undefined
  /** The other sites an image may be linked from. Without them the editor offers no image link. */
  imageHosts?: readonly string[] | undefined
}
