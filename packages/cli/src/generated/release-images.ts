// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.13.0", commit: "f453a38ee8eef1102fa0f237fd5a55377601fbfb" },
  server: { image: "supatype/server", tag: "v2.15.0", commit: "3c8aa31d64a417cd0fcb65029037096a9043bf93" },
  postgres: { image: "supatype/postgres", tag: "17.2.21", commit: "5276472ee2a71db4eb63f56c9740623210a05673" },
} as const
