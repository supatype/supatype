import { defineConfig } from "@supatype/cli"

/**
 * A drafts model for the server client's drafts tests, pushed into the test database by
 * `tests/global-setup.ts` before the suite runs.
 */
export default defineConfig({
  project: { name: "server-drafts" },
  provider: "docker",
  database: { provider: "docker" },
  server: { mode: "dev", port: 54393 },
  app: { mode: "none" },
  schema: { path: "schema/index.ts", pg_schema: "public" },
  output: {
    types: "generated/database.ts",
    client: "generated/index.d.ts",
  },
})
