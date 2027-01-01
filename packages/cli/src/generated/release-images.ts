// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.20.5", commit: "4b48b8d0acf15ed56bb3464c01031ab2ce752066" },
  server: { image: "supatype/server", tag: "v2.39.0", commit: "0e2704a537c45493dd985f13fed81248f8c32a57" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
