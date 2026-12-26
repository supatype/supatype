// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.18.0", commit: "65781abf6ab4b8ecc56a99f9e5d011746b0ee65f" },
  server: { image: "supatype/server", tag: "v2.29.0", commit: "8210c4d78176dd40ae027c5fbb6c4baf2b5e11fd" },
  postgres: { image: "supatype/postgres", tag: "18-20.6.0", commit: "98f9649b67ecc1479f5adc0e2245a2ede1193c61" },
} as const
