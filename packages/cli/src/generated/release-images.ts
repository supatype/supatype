// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.19.0", commit: "c5e2c603a2ca5792dbf8b4109a0d6244abadc412" },
  server: { image: "supatype/server", tag: "v2.32.0", commit: "daeb881a84e16ffa6a1ab68f9b813c9dcdaa44fc" },
  postgres: { image: "supatype/postgres", tag: "18-20.6.2", commit: "2b719a483fb9211e5c90e8cd483c20dc13c1da45" },
} as const
