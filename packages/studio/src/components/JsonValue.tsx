import React from "react"

/** A stored value as indented JSON, wrapping inside its cell. */
export function JsonValue({ value }: { value: unknown }): React.ReactElement {
  return <pre className="m-0 font-mono text-xs whitespace-pre-wrap break-all">{JSON.stringify(value, null, 2) ?? "null"}</pre>
}
