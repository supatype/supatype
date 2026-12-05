import React from "react"

export interface FileInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type" | "onChange" | "hidden"> {
  /** Called with the files chosen; not called when the chooser is dismissed with none. */
  onFiles: (files: FileList) => void
}

/** The browser's file chooser, never drawn: a button elsewhere opens it through `ref`. */
export const FileInput = React.forwardRef<HTMLInputElement, FileInputProps>(({ onFiles, ...props }, ref) => (
  <input
    ref={ref}
    type="file"
    hidden
    onChange={(e) => { if (e.target.files !== null && e.target.files.length > 0) onFiles(e.target.files) }}
    {...props}
  />
))
FileInput.displayName = "FileInput"
