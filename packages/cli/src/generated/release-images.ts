// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.17.1", commit: "932111c336c8f7c1fb114f40d6c80d4c85bd7b9f" },
  server: { image: "supatype/server", tag: "v2.28.0", commit: "04050a8943fda1bcb11e8ac6c8d5b112b6a630ec" },
  postgres: { image: "supatype/postgres", tag: "18-20.5.0", commit: "0315cc48a9a3b8ff0771de11863f70ef3d34dfae" },
} as const
