/**
 * The optional packages each editor feature needs, the one list the console hints are built from.
 * A test holds it to the package's own optional peers, so a hint cannot name a package the
 * package does not list or leave one out.
 */
export const FEATURE_PACKAGES = {
  codemirror: ["codemirror", "@codemirror/state"],
  lexical: ["lexical", "@lexical/react", "@lexical/rich-text", "@lexical/list", "@lexical/link", "@lexical/selection", "@lexical/code-core", "@lexical/markdown", "@lexical/table"],
  json: ["@codemirror/lang-json"],
  sql: ["@codemirror/lang-sql"],
  xml: ["@codemirror/lang-xml"],
} as const satisfies Record<string, readonly string[]>

/** A feature that needs optional packages. */
export type Feature = keyof typeof FEATURE_PACKAGES

/** The command that installs every package `feature` needs. */
export function installHint(feature: Feature): string {
  return `npm install ${FEATURE_PACKAGES[feature].join(" ")}`
}
