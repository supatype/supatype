import { defineConfig } from "@supatype/cli"

/**
 * One model, one table and one form. The frontend is a Vite and React SPA built to ./dist and
 * served by Supatype itself (app.mode: "static"), so the page and the API share one origin.
 */
export default defineConfig({
  project: { name: "auto-parts" },
  provider: "docker",
  database: { provider: "docker" },
  server: { mode: "dev", port: 54415 },
  app: {
    mode: "static",
    static_dir: "./dist",
  },
  email: { provider: "console" },
  storage: { provider: "local", local_path: ".supatype/storage" },
  schema: { path: "schema/index.ts", pg_schema: "public" },
  output: { types: "supatype/generated/database.ts" },
})
