// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.18.1", commit: "e952ad335bb17c51d4fa82f8fa93ff8e885810ab" },
  server: { image: "supatype/server", tag: "v2.32.0", commit: "daeb881a84e16ffa6a1ab68f9b813c9dcdaa44fc" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
