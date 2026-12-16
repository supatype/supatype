// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.23.1", commit: "30836b4aa791a0b34e659f018201b2caeac69a3f" },
  postgres: { image: "supatype/postgres", tag: "17-20.1.2", commit: "28894b84bd662c029a10d7c4449bfd3c56e5e06b" },
} as const
