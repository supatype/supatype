/** Where the host site's own pages are, shown in the demo's strip so the site needs no bar of its own. */
export interface DemoSiteLinks {
  home: string
  docs: string
  signup: string
}

/** Stands in for the host's origin, to check that a root-relative address stays on it. */
const HERE = "http://here.invalid"

/** True for an absolute http(s) address, or a path from the host's root. Never `javascript:` and the like. */
function isSafe(value: string): boolean {
  if (/^https?:\/\//i.test(value)) return URL.canParse(value)
  // Parsed, not matched: a browser reads "/\host" and "/<tab>/host" as another site.
  return value.startsWith("/") && URL.canParse(value, HERE) && new URL(value, HERE).origin === HERE
}

/** The links a demo address names in `home`, `docs` and `signup`; none unless all three are safe. */
export function demoSiteLinks(search: string): DemoSiteLinks | undefined {
  const params = new URLSearchParams(search)
  const [home, docs, signup] = ["home", "docs", "signup"].map((name) => params.get(name) ?? "")
  if (home === undefined || docs === undefined || signup === undefined) return undefined
  return [home, docs, signup].every(isSafe) ? { home, docs, signup } : undefined
}
