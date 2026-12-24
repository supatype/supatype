// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.17.1", commit: "932111c336c8f7c1fb114f40d6c80d4c85bd7b9f" },
  server: { image: "supatype/server", tag: "v2.29.0", commit: "8210c4d78176dd40ae027c5fbb6c4baf2b5e11fd" },
  postgres: { image: "supatype/postgres", tag: "18-20.5.1", commit: "5af58624e281cb1c719d7e19a44e81fe2c82e260" },
} as const
