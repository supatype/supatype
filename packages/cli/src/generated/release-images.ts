// Generated from release/images.json by scripts/release-images.mjs. Do not edit: run
// `bash scripts/pin.sh set <engine|server|postgres> <tag>`, which rewrites both.
export const PINNED_IMAGES = {
  engine: { image: "supatype/schema-engine", tag: "v0.18.1", commit: "e952ad335bb17c51d4fa82f8fa93ff8e885810ab" },
  server: { image: "supatype/server", tag: "v2.30.0", commit: "01a5ff97e35fc9568e930c05e9b3101ab50024bc" },
  postgres: { image: "supatype/postgres", tag: "18-20.6.2", commit: "2b719a483fb9211e5c90e8cd483c20dc13c1da45" },
} as const
