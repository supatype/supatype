// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.14.0", commit: "f3fb52189959af1e02e96d1585e1cc8d6e6d875b" },
  server: { image: "supatype/server", tag: "v2.14.0", commit: "f095e78e3f0166881111afa8c28d5015997fab75" },
  postgres: { image: "supatype/postgres", tag: "17.2.21", commit: "5276472ee2a71db4eb63f56c9740623210a05673" },
} as const
