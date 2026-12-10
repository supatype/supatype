// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.14.2", commit: "ad3a011d8333a774280451f83eda51599d7a93a9" },
  server: { image: "supatype/server", tag: "v2.17.0", commit: "496878e2541593fe420d14189d4e260edea73b03" },
  postgres: { image: "supatype/postgres", tag: "17.2.21", commit: "5276472ee2a71db4eb63f56c9740623210a05673" },
} as const
