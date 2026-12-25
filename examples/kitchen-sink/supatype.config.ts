import { defineConfig } from "@supatype/cli"
import { definePattern } from "@supatype/types"
import type { Page } from "./schema/index.js"

/**
 * Where the marketing site is served from, for Galley's Page mode and live preview.
 *
 * Empty is the deployed shape: `pnpm mode:marketing` serves the site at the gateway's own origin,
 * so a path is all Studio needs and there is no origin here to go stale. The browser test serves the
 * site on its own port beside the stack, and names that origin here.
 */
const MARKETING_ORIGIN = process.env["KITCHEN_SINK_MARKETING_ORIGIN"] ?? ""

/**
 * One project, two front ends.
 *
 * `app.mode` is a single value, the server serves one thing at `/`, so the two apps take turns
 * rather than running side by side. That is not a limitation to work around: the mode switch is
 * itself a feature, and `tests/integration/scripts/kitchen-sink-e2e.sh` asserts all three.
 *
 * Day to day, `pnpm mode:app`, `pnpm mode:marketing` and `pnpm mode:none` pick which one you are
 * working on. Each is a real `supatype app` invocation, so they rewrite this file in place rather
 * than layering a local override; expect a dirty config after switching. The committed default is
 * the SPA, because it is the deployment most projects ship.
 */
export default defineConfig({
  project: { name: "kitchen-sink" },
  provider: "docker",
  database: { provider: "docker" },
  server: { mode: "dev", port: 54480 },
  app: {
    mode: "static",
    static_dir: "./apps/app/dist",
  },
  // What `supatype deploy` builds and uploads: the same SPA the local server serves above.
  build: { directory: "./apps/app", framework: "vite", spa: true },
  email: { provider: "console" },
  storage: { provider: "local", local_path: ".supatype/storage" },
  // issue-ticket checks the caller's own token, then writes the ticket with the service role, so
  // it is the one public function here that is granted it. ping does not need it.
  functions: { serviceRole: ["issue-ticket"] },
  schema: { path: "schema/index.ts", pg_schema: "public" },
  admin: {
    // A page opens in Galley's Page mode: its own route, framed, with the block handles drawn on it
    // by `@supatype/visual-editor`. `{slug}` is filled from the record being edited.
    livePreview: {
      Page: { urlPattern: `${MARKETING_ORIGIN}/preview/{slug}` },
    },
    // A run of blocks the block picker inserts in one step. Plain text in a translated field fills
    // the default language only; `definePattern` checks each block against `Page["body"]`.
    patterns: [
      definePattern<Page["body"]>({
        name: "talk-landing",
        label: "Talk landing",
        description: "A hero, an introduction and the speaker grid",
        fields: ["Page.body"],
        blocks: [
          { type: "hero", data: { heading: "Join us in Lisbon" } },
          { type: "prose", data: { body: "Two days of talks about building on Postgres." } },
          { type: "speakerGrid", data: { heading: "Speakers", limit: 12 } },
        ],
      }),
    ],
  },
  output: {
    types: "supatype/generated/database.ts",
    client: "supatype/generated/index.d.ts",
  },
})
