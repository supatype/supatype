// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.0", commit: "f9ea1bcb4a8f5d6738284727bcc87a8b3213d000" },
  server: { image: "supatype/server", tag: "v2.27.0", commit: "4934e8210d107e5c4b84f7635077aec449f7ab21" },
  postgres: { image: "supatype/postgres", tag: "18-20.3.0", commit: "7993437a0e3daad2fa8044a4ac6009f877ddb719" },
} as const
