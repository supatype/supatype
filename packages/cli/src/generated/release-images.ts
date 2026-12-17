// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.24.1", commit: "f3f5a93913d40bf3cb6dbaee713d99a176494bdc" },
  postgres: { image: "supatype/postgres", tag: "18-20.2.0", commit: "f3faafecd82e681e60c13a0a9b435fba302dab86" },
} as const
