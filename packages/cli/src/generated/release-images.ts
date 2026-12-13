// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.18.0", commit: "66728fb096482eb04115c42e4bbad292cb251fbe" },
  postgres: { image: "supatype/postgres", tag: "17.2.21", commit: "5276472ee2a71db4eb63f56c9740623210a05673" },
} as const
