// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.19.0", commit: "c5e2c603a2ca5792dbf8b4109a0d6244abadc412" },
  server: { image: "supatype/server", tag: "v2.33.1", commit: "927d11668ec088efe09c0ddc3a2688492c585238" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
