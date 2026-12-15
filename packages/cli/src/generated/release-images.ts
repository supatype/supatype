// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.22.0", commit: "c1544f70559eb8aa700ee1a9caee077137ce05ed" },
  postgres: { image: "supatype/postgres", tag: "17.2.22", commit: "fb4a17c437cfc3be8985020c56975a20a0433601" },
} as const
