// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.20.4", commit: "d7ffb337e9b4f91f324426653759022d2d25b8a3" },
  server: { image: "supatype/server", tag: "v2.37.0", commit: "5ee3dfb9e528a72d52383e9b0e8cd9f21fc77e32" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
