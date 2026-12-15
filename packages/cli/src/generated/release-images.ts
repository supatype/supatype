// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.23.0", commit: "95da06a4e0eb30dbb2d2a09bff816eb43bb5597f" },
  postgres: { image: "supatype/postgres", tag: "17.2.22", commit: "fb4a17c437cfc3be8985020c56975a20a0433601" },
} as const
