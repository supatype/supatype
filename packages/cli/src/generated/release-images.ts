// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.12.0", commit: "08896b3451548e0928818639b421a68bf4b84feb" },
  server: { image: "supatype/server", tag: "v2.8.0", commit: "ff50ffb59de22a4ecb7f5666ed9f217cfe225df1" },
  postgres: { image: "supatype/postgres", tag: "17.2.17", commit: "ff08da310162a81dae97ea49c433e92d6dd6449f" },
} as const
