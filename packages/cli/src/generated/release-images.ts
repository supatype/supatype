// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.12.0", commit: "08896b3451548e0928818639b421a68bf4b84feb" },
  server: { image: "supatype/server", tag: "v2.6.1", commit: "decc8f9cdc48cba7755e5e32250e21705786d5c5" },
  postgres: { image: "supatype/postgres", tag: "17.2.16", commit: "ff4a061e5bc49eebbf8b881812d028b4774d474b" },
} as const
