// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.13.0", commit: "f453a38ee8eef1102fa0f237fd5a55377601fbfb" },
  server: { image: "supatype/server", tag: "v2.14.0", commit: "f095e78e3f0166881111afa8c28d5015997fab75" },
  postgres: { image: "supatype/postgres", tag: "17.2.19", commit: "8495e1e6727516d59f0bd9e10c4ebf82309d2a77" },
} as const
