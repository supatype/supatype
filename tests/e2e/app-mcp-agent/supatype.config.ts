import { defineConfig } from "@supatype/cli"

// The project the app MCP agent test runs against: a self-host Compose stack with the app MCP on.
export default defineConfig({
  project: { name: "amcp3" },
  provider: "docker",
  database: { provider: "docker" },
  server: { mode: "standalone", domain: "" },
  app: { mode: "none" },
  environments: { default: "production" },
  email: { provider: "console" },
  mcp: {
    app: {
      enabled: true,
      name: "Acme Tasks",
      instructions: "Manage the signed-in user tasks in Acme.",
      limits: { perUserInFlight: 2, perUserPerMinute: 120 },
    },
  },
  storage: { provider: "local", local_path: ".supatype/storage" },
  schema: { path: "schema/index.ts", pg_schema: "public" },
  realtime: { channels: "declared" },
  output: { types: "types/database.ts", client: "supatype/generated/index.d.ts" },
})
