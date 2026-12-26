/** Names as a reader says them: "YouTube, Vimeo or CodeSandbox". */
export function orList(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1] ?? ""}`
}
