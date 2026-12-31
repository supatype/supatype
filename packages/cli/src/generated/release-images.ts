// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.20.3", commit: "339e300737c7c0615272e8f042f653ae5a36240c" },
  server: { image: "supatype/server", tag: "v2.38.0", commit: "9e39c323c03477d4b62de41ee13f41bbef170e28" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
