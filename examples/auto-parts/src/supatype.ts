import { createClient } from "../supatype/generated/client"

/** A dev build's anon key, from `.env.development.local`. A production build has none. */
const devAnonKey: unknown = import.meta.env.VITE_SUPATYPE_ANON_KEY

/**
 * The page is served by Supatype itself (app.mode: "static"), so the API lives at the same origin.
 * The anon key is not built in: `index.html` loads `/supatype-env.js` from the server that serves
 * the page, and the client reads the key from it at its first request.
 */
export const supatype = createClient({
  url: typeof window !== "undefined" ? window.location.origin : "http://localhost:18473",
  anonKey: typeof devAnonKey === "string" ? devAnonKey : undefined,
})
