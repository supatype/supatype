/** A function's pages, and their addresses, for each menu that lists them. */

export const FUNCTION_TABS = [{ id: "invoke", label: "Invoke" }, { id: "logs", label: "Logs" }, { id: "env", label: "Environment Variables" }] as const
export type FunctionTab = (typeof FUNCTION_TABS)[number]["id"]

/** The tab an address names, or the first for one that names none. */
export const functionTabOf = (named: string | null | undefined): FunctionTab => FUNCTION_TABS.find((tab) => tab.id === named)?.id ?? "invoke"

export const functionPath = (name: string, tab: FunctionTab): string => `/edge-functions/${encodeURIComponent(name)}/${tab}`
