// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.15.1", commit: "9bb3dae8c2d3cc98ddf36b0af12fa071ce7c7296" },
  server: { image: "supatype/server", tag: "v2.25.0", commit: "545bc885c056a608c22e8e6732edd5a17b2eebc6" },
  postgres: { image: "supatype/postgres", tag: "18-20.2.0", commit: "f3faafecd82e681e60c13a0a9b435fba302dab86" },
} as const
