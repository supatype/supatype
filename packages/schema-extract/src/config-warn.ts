/** Where a config check says something that is not a refusal. The CLI prints it; the compile image has no one to tell. */
export type ConfigWarn = (message: string) => void

/** The `warn` for a caller with nowhere to put a warning. */
export const ignoreWarning: ConfigWarn = () => undefined
