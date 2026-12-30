// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.20.2", commit: "6f337362a95b36aae1be90f9dac3a717cea62ba1" },
  server: { image: "supatype/server", tag: "v2.35.0", commit: "1a53b4cf7478fc97f156ae39b4468d249a481587" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
