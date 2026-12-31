// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.20.3", commit: "339e300737c7c0615272e8f042f653ae5a36240c" },
  server: { image: "supatype/server", tag: "v2.37.0", commit: "5ee3dfb9e528a72d52383e9b0e8cd9f21fc77e32" },
  postgres: { image: "supatype/postgres", tag: "18-20.9.0", commit: "319f6f5fc52ee195880558d7c1d2e1b0c172d0eb" },
} as const
