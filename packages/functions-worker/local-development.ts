/**
 * Imported by the entry `supatype dev` writes, ahead of main.ts: this worker runs for a developer on
 * their own machine, so a failed call answers with the error's text. The server that runs that entry
 * passes on only the variables it knows, so this is set here. main.ts reads it once, at start, and no
 * deployed worker imports this file.
 */
import { runtime } from "./runtime.ts"

runtime.env.set("SUPATYPE_FUNCTIONS_ERROR_DETAILS", "true")
