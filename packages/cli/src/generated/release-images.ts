// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.21.0", commit: "eb646f4131ed2da72660f006e4c0409f0005f864" },
  server: { image: "supatype/server", tag: "v2.42.1", commit: "11ab7868cc5cebe73d2bb0765d4d63cef61d0031" },
  postgres: { image: "supatype/postgres", tag: "18-20.7.1", commit: "da1bd930a68b94c6a1d86416d481abd904d50eae" },
} as const
