// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.24.0", commit: "30221732295d8a02195cbc00ecc79d527e7bda66" },
  postgres: { image: "supatype/postgres", tag: "18-20.2.0", commit: "f3faafecd82e681e60c13a0a9b435fba302dab86" },
} as const
