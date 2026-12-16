// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.23.3", commit: "837c813498c53e573c617b4e232d12e019aa7b00" },
  postgres: { image: "supatype/postgres", tag: "17.2.22", commit: "fb4a17c437cfc3be8985020c56975a20a0433601" },
} as const
