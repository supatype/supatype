// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.20.3", commit: "339e300737c7c0615272e8f042f653ae5a36240c" },
  server: { image: "supatype/server", tag: "v2.39.0", commit: "0e2704a537c45493dd985f13fed81248f8c32a57" },
  postgres: { image: "supatype/postgres", tag: "18-20.9.1", commit: "fd29bce1e53cfa117eeb98f285c43b381f2a85ef" },
} as const
