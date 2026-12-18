import { defineConfig } from "@supatype/cli"

/**
 * Shopify starter: an embedded admin SPA served by Supatype itself, backed by the `shopify`
 * integration definition in ./integrations/shopify and the synced models in ./schema.
 *
 * The page and the API share one origin, so there is no CORS and one `supatype dev` command runs
 * everything after `pnpm build`.
 */
export default defineConfig({
  project: { name: "shopify" },
  provider: "docker",
  database: { provider: "docker" },
  server: { mode: "dev", port: 54481 },
  app: {
    mode: "static",
    static_dir: "./dist",
  },
  email: { provider: "console" },
  storage: { provider: "local", local_path: ".supatype/storage" },
  schema: { path: "schema/index.ts", pg_schema: "public" },
  output: {
    types: "supatype/generated/database.ts",
    client: "supatype/generated/index.d.ts",
  },
})
