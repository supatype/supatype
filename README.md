<p align="center">
   <img src="https://raw.githubusercontent.com/supatype/.github/refs/heads/main/profile/supatype-icon.svg" width="80" alt="Supatype" />
</p>

# Supatype

**Zero drift.**

Postgres, migrations, row-level security, API, realtime, storage, Studio and the typed client your components use, all from the TypeScript you already write. Change a field once. Nothing else to update.

One set of types runs your whole stack, database to component. Rename a field and the build fails instead of production.

**Website & docs:** [supatype.com](https://supatype.com/) · **Org overview:** [github.com/supatype](https://github.com/supatype) · **Discord:** [discord.gg/TzMtynufEH](https://discord.gg/TzMtynufEH)

User guides: [docs](https://supatype.com/docs) · [local dev](https://supatype.com/docs#local-dev) · [self-host](https://supatype.com/docs#self-host) · [deploy to a VM with GitHub Actions](https://supatype.com/docs/guides/deploy-vm-github-actions)

---

## Quick start

You need Node.js 18 or later for the CLI (20.19 or later, or 22.12 or later on Node 22, for the Vite 8 app `supatype init` sets up), and Docker for the default local stack.

```bash
npm install -g @supatype/cli
mkdir my-app && cd my-app
supatype init
supatype dev
```

On Linux and macOS you can also install the CLI with the install script or Homebrew. On Windows, use npm.

```bash
curl -fsSL https://supatype.com/install.sh | bash
brew install supatype/tap/supatype
```

`supatype dev` applies your schema, then watches it: save a change to `schema/index.ts` and it
migrates the database and regenerates the typed client. It keeps running, so use a second terminal
for everything else:

```bash
supatype diff       # preview what a push would change
supatype push       # apply the schema to another database (staging, production, a self-hosted server)
supatype generate   # regenerate types and clients only
```

Upgrading from 0.6.0? Read [UPGRADING.md](UPGRADING.md) first.

---

## Deployment modes

| Mode | Command | Postgres | Everything else |
|------|---------|----------|-----------------|
| **Dev** | `supatype dev` | **Docker** (`provider: "docker"`, what `init` writes) or native (`provider: "native"`) | **Docker Compose** with the self-host images, or native **engine** + **supatype-server** binaries |
| **Self-host** | `supatype self-host compose up` | Docker (`supatype/postgres`) | **Docker Compose**, on the exact images each CLI release was tested with (override with `SUPATYPE_*_IMAGE` in `.env`) |
| **Cloud** | `supatype login`, `supatype link`, `supatype deploy` | Managed | Supatype Cloud (open beta: [start free](https://supatype.com/#cloud)) |

---

## Packages

Every package consumes the same generated types; nothing in your app introspects the database after the fact or keeps its own copy of the model.

| Package | What it is |
|---------|------------|
| [`@supatype/cli`](packages/cli) | The `supatype` CLI: init, dev, diff, push, generate, pull, rename, migrate, self-host, functions |
| [`@supatype/types`](packages/types) | Type primitives for schemas: `Model<…>`, field types, relations, access rules, `Bucket<…>` |
| [`@supatype/client`](packages/client) | Typed client: REST, auth, storage, realtime, topics |
| [`@supatype/react`](packages/react) | React hooks: `useQuery`, `useMutation`, `useAuth`, `SupatypeProvider` |
| [`@supatype/react-auth`](packages/react-auth) | Pre-built auth UI for React |
| [`@supatype/react-native`](packages/react-native) | React Native client, secure session storage, PKCE OAuth deep links |
| [`@supatype/react-native-auth`](packages/react-native-auth) | Pre-built auth UI for React Native |
| [`@supatype/vue`](packages/vue) | Vue composables |
| [`@supatype/svelte`](packages/svelte) | Svelte stores |
| [`@supatype/solid`](packages/solid) | Solid primitives |
| [`@supatype/ssr`](packages/ssr) | Cookie-based auth for server components, route handlers and middleware |
| [`@supatype/plugin-sdk`](packages/plugin-sdk) | Build custom field types, composites, providers and Studio widgets |
| [`@supatype/plugin-seo`](packages/plugin-seo), [`plugin-color-picker`](packages/plugin-color-picker), [`plugin-phone-field`](packages/plugin-phone-field) | First-party plugins |
| [`@supatype/stripe`](packages/stripe) | Stripe payments: products and prices edited in Studio, checkout, a billing page and payment records |
| [`@supatype/ui`](packages/ui) | React components styled with Tailwind, which your Tailwind build must scan (v4 `@source`, v3 `content`; see its README). The rich text editor it used to hold is in `@supatype/editor`; the old imports still work, deprecated |
| [`@supatype/editor`](packages/editor) | The Lexical rich text editor Studio and AutoForm use, for your own app: slash menu, Markdown shortcuts, code blocks, tables, images, embeds, dividers and block moves, with Lexical as optional peers |
| [`@supatype/visual-editor`](packages/visual-editor) | Page-side bridge for editing a site in place from Studio: block markers, an edit overlay, and live data |
| [`@supatype/common`](packages/common) | Shared web-app utilities |

Services (shipped as images, not npm libraries): [`studio`](packages/studio) (admin panel and CMS), [`storage`](packages/storage), [`realtime`](packages/realtime), [`functions-worker`](packages/functions-worker) (Deno edge functions).

---

## Examples

[`examples/`](examples/) has runnable projects. **Start with [`kitchen-sink`](examples/kitchen-sink/)** for a tour of nearly every feature, or [`blog`](examples/blog/) for something small to copy. The [examples index](examples/README.md) lists the rest (Expo auth, edge functions, realtime, validation, self-host).

---

## Supatype Cloud MCP server

The hosted Supatype Cloud MCP server connects your AI agent to the projects in your Supatype Cloud organisations. It is a remote server at `https://mcp.supatype.com/mcp` (Streamable HTTP, OAuth sign-in), listed in the MCP Registry as `com.supatype/platform`. There is nothing to install.

With it, an agent can:

- list your organisations, projects and environments
- read models and records, and create, update, delete, draft and publish records
- plan and apply schema changes, deploy and roll back functions, and publish static sites, if you allow it when you sign in

The agent acts with your Studio role. Schema, function and site changes to production wait for a person to approve them in Studio. The server cannot create, pause or delete projects, or change billing.

**Connect Claude Code:**

```bash
claude mcp add --transport http supatype https://mcp.supatype.com/mcp
```

Then run `/mcp` in Claude Code and choose `supatype`. Your browser opens a Supatype page: sign in with your Cloud account, choose which organisations the agent can use and whether it is read only, then approve.

**Who can use it:** anyone with a Supatype Cloud account that belongs to an organisation with a project. Cloud is in open beta, so there is no access request or approval step: [start free](https://supatype.com/#cloud), create a project, then connect your agent. The server does not work with self-hosted stacks.

**Not the same as:**

- the [CLI](packages/cli), which runs on your machine. Its `supatype mcp` command starts a separate, local MCP server for one project directory.
- the [agent skill](#agent-skill), which gives a coding agent instructions for the Supatype schema and CLI. The skill itself does not connect to Cloud.

Setup for other clients, the full tool list, permissions and limits are in the **[MCP guide](https://supatype.com/docs/mcp#platform)**.

---

## Agent skill

[`skills/supatype/`](skills/supatype/) is an agent skill that teaches coding agents the Supatype schema and CLI. It installs as a plugin for Claude Code and Cursor; see [`plugins/README.md`](plugins/README.md).

---

## Monorepo development

Turborepo + pnpm workspaces. All packages are ESM.

```bash
pnpm install
pnpm dev:local    # CLI against the tests/integration fixture
pnpm build
pnpm typecheck
pnpm --filter @supatype/cli test
```

Overrides: `supatype.local.config.ts` beside `supatype.config.ts` (gitignored, deep-merged for local dev).

### Binary cache

The CLI downloads the schema engine and `supatype-server` from `https://releases.supatype.com` and caches them.

```bash
supatype update
supatype cache list
```

---

## License

Licensing is per package, and each package directory has its own `LICENSE` file:

- **MIT:** the libraries you install in your app: `client`, `types`, the framework bindings (`react`, `react-native`, `vue`, `svelte`, `solid`), `ssr`, the auth UI packages, the plugin packages, `ui` and `common`.
- **Apache 2.0:** the CLI and services (`cli`, `studio`, `storage`, `realtime`, `functions-worker`, `self-host-control`) and the rest of this repository ([LICENSE](LICENSE)).

The API server and the Postgres image live in their own repositories: [supatype/server](https://github.com/supatype/server) is MIT, and [supatype/postgres](https://github.com/supatype/postgres) is under the PostgreSQL License.

The schema engine the CLI downloads is not in this repository: its source is at
[github.com/supatype/schema-engine](https://github.com/supatype/schema-engine). It is
source-available under the Business Source License 1.1: you can run it in production for your own
applications, self-hosted or for clients, but not offer it to others as a hosted service or sell a
product whose primary value is the engine, and each version becomes Apache 2.0 four years after its
release.
`supatype-engine licence` prints the terms. See the [licensing page](https://supatype.com/licensing) and [NOTICE](NOTICE).

Contributions need a signed [Contributor License Agreement](CLA.md); see
[CONTRIBUTING.md](CONTRIBUTING.md).
