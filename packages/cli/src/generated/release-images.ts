// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.16.0", commit: "9d3b970a63671c302352b555543fe156304c7568" },
  server: { image: "supatype/server", tag: "v2.28.0", commit: "04050a8943fda1bcb11e8ac6c8d5b112b6a630ec" },
  postgres: { image: "supatype/postgres", tag: "18-20.3.0", commit: "7993437a0e3daad2fa8044a4ac6009f877ddb719" },
} as const
