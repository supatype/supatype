// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.13.0", commit: "f453a38ee8eef1102fa0f237fd5a55377601fbfb" },
  server: { image: "supatype/server", tag: "v2.13.0", commit: "2ab9fe74eb0139af2abdb8725ea4e1dca14ee96d" },
  postgres: { image: "supatype/postgres", tag: "17.2.19", commit: "8495e1e6727516d59f0bd9e10c4ebf82309d2a77" },
} as const
