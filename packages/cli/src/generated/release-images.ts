// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.20.0", commit: "edb01fdfd65cb17f3ffe8eda4ba915260ad89f1e" },
  postgres: { image: "supatype/postgres", tag: "17.2.22", commit: "fb4a17c437cfc3be8985020c56975a20a0433601" },
} as const
