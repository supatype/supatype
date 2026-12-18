import { createClient } from "../supatype/generated/client"

/** A dev build's anon key, from `.env.development.local`. A production build has none. */
const devAnonKey: unknown = import.meta.env.VITE_SUPATYPE_ANON_KEY

/**
 * Supatype serves this build (`app.mode: "static"`), so the API is the page's own origin. The anon
 * key comes from `/supatype-env.js` at first request; a production build carries no key.
 *
 * The session is kept in memory: every load exchanges a fresh App Bridge session token, so no
 * merchant session is left in localStorage or cookies inside the Shopify Admin iframe.
 */
export const supatype = createClient({
  url: typeof window !== "undefined" ? window.location.origin : "http://localhost:54481",
  anonKey: typeof devAnonKey === "string" ? devAnonKey : undefined,
  auth: { persistSession: false },
})
