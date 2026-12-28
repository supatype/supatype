import { describe, expect, it } from "vitest"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { runtimeRouteSpec } from "../src/runtime-routes.js"
import { buildKongDeclarative } from "../src/kong-config.js"
import { composeDockerImageEnv, composeHostPath, isRegistryPullableImageRef, renderSelfHostCompose, writeSelfHostCompose } from "../src/self-host-compose.js"
import { updateAppConfigInProject, updateServerConfigInProject } from "../src/app-config.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { DENO_RELEASE_PIN } from "../src/release-pins.js"
import { RELEASE_IMAGES } from "../src/release-images.js"
import {
  CONTROL_PLANE_SECRET_ENV,
  OBJECT_STORE_ACCESS_KEY_ENV,
  OBJECT_STORE_SECRET_KEY_ENV,
  seedMissingLocalSecrets,
} from "../src/local-secrets.js"
import { readEnvFile } from "../src/env-file.js"
import { isArrayOf, isJsonObject, isShape, isString } from "@supatype/shared"
import { parseJsonAs } from "./support/json.js"
import { composeServiceBlocks } from "./support/compose-services.js"
import { VALKEY_IMAGE } from "../src/release-images.js"
import { SERVER_MIN_FOR_WORKER_SECRET } from "../src/worker-secret-floor.js"

/**
 * One service's block from a rendered compose file.
 *
 * Compose is asserted as text here rather than parsed, because the CLI ships no YAML parser and a
 * test is not worth a dependency. Slicing to a single service is what keeps that honest: service
 * names and `condition: service_healthy` both recur, so a whole-document substring match would
 * pass on another service's dependency.
 */
function serviceBlock(compose: string, name: string): string {
  const lines = compose.split("\n")
  const start = lines.indexOf(`  ${name}:`)
  if (start === -1) return ""
  const after = lines.slice(start + 1).findIndex((l) => /^ {2}[a-z][a-z0-9-]*:$/.test(l))
  return lines.slice(start, after === -1 ? lines.length : start + 1 + after).join("\n")
}

const baseConfig: SupatypeProjectConfig = {
  project: { name: "acme" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
  versions: {
    engine: "0.4.2",
    server: SERVER_MIN_FOR_WORKER_SECRET,
    postgres: "17.2",
    deno: DENO_RELEASE_PIN,
  },
}

/**
 * The same project with no `versions.postgres` pin.
 *
 * The keyspace is served by the image, and the cache provider follows the image a pin resolves to
 * (see postgres-image.ts). The tests about the default run on the compose default image, so they
 * say which world they are in rather than inheriting one from how a pin resolves.
 */
const unpinnedPostgres = (config: SupatypeProjectConfig): SupatypeProjectConfig => {
  const { postgres: _dropped, ...rest } = config.versions ?? {}
  return { ...config, versions: rest }
}

describe("runtime contract", () => {
  it("includes core route families", () => {
    const paths = runtimeRouteSpec().flatMap((r) => r.paths)
    for (const path of ["/rest/v1/", "/auth/v1/", "/storage/v1/", "/realtime/v1/", "/functions/v1/", "/graphql/v1"]) {
      expect(paths).toContain(path)
    }
  })

  it("renders app root route when upstream is provided", () => {
    const paths = runtimeRouteSpec({ appUpstream: "http://app:3000" }).flatMap((r) => r.paths)
    expect(paths).toContain("/")
  })

  it("renders app root route for static service URL", () => {
    const paths = runtimeRouteSpec({ staticAppServiceUrl: "http://static-app:8080" }).flatMap((r) => r.paths)
    expect(paths).toContain("/")
  })

  it("self-host kong uses unified supatype-server gateway", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    expect(kong).toContain("http://server:9999")
    expect(kong).toContain("/rest/v1/")
    expect(kong).toContain("/auth/v1/")
    expect(kong).toContain("/storage/v1/")
    expect(kong).toContain("/realtime/v1/")
    expect(kong).toContain("/functions/v1/")
    expect(kong).toContain("/graphql/v1")
    expect(kong).not.toContain("http://postgrest:3000/rpc/graphql")
    expect(kong).not.toContain("http://storage:5000")
  })

  it("self-host kong routes studio auth and proxy to supatype-server before static studio", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    const studioAuthIdx = kong.indexOf("/studio/auth/")
    const studioProxyIdx = kong.indexOf("/studio/proxy/")
    const studioStaticIdx = kong.lastIndexOf("/studio/")
    expect(studioAuthIdx).toBeGreaterThan(-1)
    expect(studioProxyIdx).toBeGreaterThan(-1)
    expect(studioAuthIdx).toBeLessThan(studioStaticIdx)
    expect(studioProxyIdx).toBeLessThan(studioStaticIdx)
    expect(kong).toContain("name: supatype-server-studio-auth")
    expect(kong).toContain("name: supatype-server-studio-proxy")
  })

  it("self-host kong proxies exact /studio to studio UI", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    expect(kong).toContain("name: studio-exact")
    expect(kong).toContain("~/studio$")
    expect(kong).not.toContain("name: redirect")
  })

  it("kong declarative output contains route contract paths", () => {
    const kong = buildKongDeclarative({ appUpstream: "http://app:3000" })
    expect(kong).toContain("/rest/v1/")
    expect(kong).toContain("/auth/v1/")
    expect(kong).toContain("/storage/v1/")
    expect(kong).toContain("/realtime/v1/")
    expect(kong).toContain("/functions/v1/")
    expect(kong).toContain("- /")
  })

  // With API_EXTERNAL_URL unset, every service was told its public address was on 18473 while Kong
  // was published on SUPATYPE_KONG_PORT, so auth links named another project's gateway.
  it("self-host compose falls back to the published Kong port for the public address", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).toContain("${API_EXTERNAL_URL:-http://localhost:${SUPATYPE_KONG_PORT:-18473}}")
    expect(compose).not.toContain("${API_EXTERNAL_URL:-http://localhost:18473}")
  })

  it("self-host compose render is deterministic for same config", () => {
    const first = renderSelfHostCompose({ ...baseConfig, app: { mode: "proxy", upstream: "http://app:3000" } })
    const second = renderSelfHostCompose({ ...baseConfig, app: { mode: "proxy", upstream: "http://app:3000" } })
    expect(first).toBe(second)
  })

  it("self-host compose hands the server the CORS allow-list from .env", () => {
    // A standalone server answers browsers from its own origin only, unless
    // SUPATYPE_CORS_ALLOW_ORIGINS lists others. Studio tells self-host operators to set it in
    // .env, which does nothing unless the compose passes it through.
    const server = serviceBlock(renderSelfHostCompose({ ...baseConfig, server: { mode: "standalone" } }), "server")
    expect(server).toContain('SUPATYPE_CORS_ALLOW_ORIGINS: "${SUPATYPE_CORS_ALLOW_ORIGINS:-}"')
  })

  it("self-host compose exposes the managed schema over REST, not a hardcoded public", () => {
    // The literal here was the reason a non-default pg_schema pushed correctly and then answered
    // PGRST106 on every request: the engine had moved and PostgREST was never told.
    const compose = renderSelfHostCompose({
      ...baseConfig,
      schema: { pg_schema: "app" },
    })
    expect(compose).toContain('PGRST_DB_SCHEMA: "app, supatype, graphql_public, auth"')
    expect(compose).not.toContain('PGRST_DB_SCHEMA: "public,')
  })

  it("self-host compose honours an explicit api_schemas list verbatim", () => {
    const compose = renderSelfHostCompose({
      ...baseConfig,
      schema: { pg_schema: "app", api_schemas: ["app", "reporting"] },
    })
    expect(compose).toContain('PGRST_DB_SCHEMA: "app, reporting"')
  })

  it("self-host compose does not inject a synthetic app-proxy service", () => {
    const compose = renderSelfHostCompose({ ...baseConfig, app: { mode: "proxy", upstream: "http://app:3000" } })
    expect(compose).not.toContain("ghcr.io/supatype/app-proxy")
    expect(compose).not.toContain("\n  app:\n")
  })

  // The server and the control plane each fell back to a different directory when static_dir was
  // unset (./public and ./dist), so a deploy wrote where the server did not serve. One rule now,
  // init's: ./dist for a Vite-built app, else ./public.
  it.each([
    ["a site with no build", { mode: "static" as const }, "public"],
    ["a Vite-built site", { mode: "static" as const, vite_dev_url: "http://127.0.0.1:5173" }, "dist"],
  ])("serves and deploys %s from one directory when static_dir is unset", (_label, app, dir) => {
    const compose = renderSelfHostCompose({ ...baseConfig, app })
    expect(compose).toContain(`SUPATYPE_APP_STATIC_DIR: /project/${dir}`)
    expect(compose).toContain(`SUPATYPE_STATIC_ROOT: /project/${dir}`)
  })

  it("deploys an app with no static_dir and no Vite to ./public, as a static one is served", () => {
    expect(renderSelfHostCompose({ ...baseConfig, app: { mode: "none" } })).toContain("SUPATYPE_STATIC_ROOT: /project/public")
  })

  it("self-host compose configures static app on supatype-server", () => {
    const compose = renderSelfHostCompose({ ...baseConfig, app: { mode: "static", static_dir: "./public" } })
    expect(compose).toContain('SUPATYPE_APP_MODE: static')
    expect(compose).toContain("SUPATYPE_APP_STATIC_DIR: /project/public")
    expect(compose).not.toContain("static-app:")
  })

  it("self-host compose includes schema-engine tools profile", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).toContain("\n  schema-engine:\n")
    expect(compose).toContain('profiles: ["tools"]')
    expect(compose).toContain(RELEASE_IMAGES.engine)
  })

  // PostgREST must connect as `authenticator`, never as POSTGRES_USER. POSTGRES_USER is
  // `supatype_admin`, a superuser, and a superuser session may SET ROLE to any role in the
  // cluster: so a request whose JWT named one got it. Verified against a live stack: a
  // token with `role: "supatype_admin"` returned every row of an RLS-protected table.
  it("self-host compose connects PostgREST as authenticator, not the superuser", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).toContain("PGRST_DB_URI: postgresql://authenticator:")
    expect(compose).not.toMatch(/PGRST_DB_URI:.*POSTGRES_USER/)
    expect(compose).not.toMatch(/PGRST_DB_URI:.*supatype_admin/)
  })

  // A separate credential, so rotating the operator's POSTGRES_PASSWORD cannot take the REST
  // API down with it. Unset is a hard compose error rather than an empty password.
  it("gives PostgREST its own credential, not POSTGRES_PASSWORD", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).toMatch(/PGRST_DB_URI:.*\$\{AUTHENTICATOR_PASSWORD:\?/)
    expect(compose).not.toMatch(/PGRST_DB_URI:.*POSTGRES_PASSWORD/)
    expect(compose).toMatch(/AUTHENTICATOR_PASSWORD: \$\{AUTHENTICATOR_PASSWORD:\?/)
  })

  // `supatype dev --provider docker` renders *this* file, so a `${VAR:?}` with no default
  // takes local dev down before anything starts, `docker compose` refuses to interpolate and
  // exits 1. Adding one therefore means wiring it into `upsertDevComposeEnv` as well. This
  // list is the reminder; if it fails, do that rather than just updating the list.
  it("requires only variables the dev path also sets", () => {
    const compose = renderSelfHostCompose(baseConfig)
    const required = [...compose.matchAll(/\$\{([A-Z0-9_]+):\?/g)].map((m) => m[1])
    expect([...new Set(required)].sort()).toEqual([
      "AUTHENTICATOR_PASSWORD",
      "JWT_SECRET",
      "POSTGRES_PASSWORD",
      // The control plane's credential for realtime's admin API. Written by upsertDevComposeEnv
      // (through anonKeyEnvUpdates) on the dev path and by fillMissingKeys on self-host.
      "SERVICE_ROLE_KEY",
      // Generated by writeSelfHostCompose itself, which every dev and self-host path calls.
      "SUPATYPE_CONTROL_PLANE_SECRET",
      // The forwarding secret (D14), generated by writeSelfHostCompose the same way.
      "SUPATYPE_FORWARDING_SECRET",
      // The keyspace password (N-RB2), generated by writeSelfHostCompose where the image takes one.
      "SUPATYPE_KEYSPACE_PASSWORD",
      // The MCP gateway key the server and the mcp service share, generated by writeSelfHostCompose too.
      "SUPATYPE_MCP_GATEWAY_KEY",
      // The object store's login (issue 71), generated by writeSelfHostCompose too.
      "SUPATYPE_OBJECT_STORE_ACCESS_KEY",
      "SUPATYPE_OBJECT_STORE_SECRET_KEY",
      // The Studio SQL editor's own login. Seeded by seedMissingLocalSecrets on the dev path.
      "SUPATYPE_SQL_EDITOR_PASSWORD",
      // The secret the server proves itself to the functions worker with, generated by writeSelfHostCompose.
      "SUPATYPE_WORKER_SECRET",
    ])
  })

  // The editor password is required, never defaulted, so the dev path has to be the thing that
  // supplies it. A project with no .env at all is the case that would otherwise fail to start.
  it("seeds the SQL editor password on the dev path, with no published default in compose", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-editor-seed-"))
    try {
      expect(Object.keys(seedMissingLocalSecrets(dir, baseConfig))).toContain("SUPATYPE_SQL_EDITOR_PASSWORD")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).not.toMatch(/\$\{SUPATYPE_SQL_EDITOR_PASSWORD:-/)
    expect(serviceBlock(compose, "db")).toMatch(
      /SUPATYPE_SQL_EDITOR_PASSWORD: \$\{SUPATYPE_SQL_EDITOR_PASSWORD:\?/,
    )
  })

  // The SQL editor connects as its own non-superuser role. The owner URL stays alongside it,
  // because the server falls back to it and still uses it for the membership path.
  it("gives the server an editor DSN that logs in as supatype_sql_editor", () => {
    const server = serviceBlock(renderSelfHostCompose(baseConfig), "server")
    expect(server).toContain(
      'SUPATYPE_SQL_EDITOR_DATABASE_URL: "postgresql://supatype_sql_editor:${SUPATYPE_SQL_EDITOR_PASSWORD:?SUPATYPE_SQL_EDITOR_PASSWORD is missing from .env}@db:5432/${POSTGRES_DB:-supatype}"',
    )
    expect(server).toMatch(/SUPATYPE_SQL_DATABASE_URL: "postgresql:\/\/\$\{POSTGRES_USER/)
  })

  // The app MCP's transaction path runs project SQL, so it must not log in as `authenticator`, which
  // is also a member of service_role. It uses its own login on the same host and database as
  // PostgREST, and searches the schemas PostgREST does (one value, so they cannot drift).
  it("gives the server its own data login, on PostgREST's host and database, and PostgREST's search path", () => {
    const compose = renderSelfHostCompose(baseConfig)
    const server = serviceBlock(compose, "server")
    const postgrest = serviceBlock(compose, "postgrest")
    const uri = /PGRST_DB_URI: (.+)/.exec(postgrest)?.[1]?.trim()
    const path = /PGRST_DB_EXTRA_SEARCH_PATH: (.+)/.exec(postgrest)?.[1]?.trim()
    expect(uri).toContain("authenticator:")
    expect(path).toBeDefined()
    const dataUrl = /SUPATYPE_DATA_DATABASE_URL: "(.+)"/.exec(server)?.[1]
    expect(dataUrl).toContain("postgresql://supatype_mcp_data:")
    expect(dataUrl).not.toContain("authenticator")
    expect(dataUrl).toContain("SUPATYPE_MCP_DATA_PASSWORD")
    // Same host, port and database: everything after the credentials.
    const hostAndDatabase = (url: string | undefined): string | undefined => url?.slice(url.lastIndexOf("@"))
    expect(hostAndDatabase(dataUrl)).toBe(hostAndDatabase(uri))
    // The image's bootstrap sets the login's password from the same variable.
    expect(serviceBlock(compose, "db")).toContain(
      "SUPATYPE_MCP_DATA_PASSWORD: ${SUPATYPE_MCP_DATA_PASSWORD:-}",
    )
    expect(server).toContain(`SUPATYPE_DATA_EXTRA_SEARCH_PATH: "${path}"`)
  })

  // The whole point of requiring them: a service must never fall back to a secret published in
  // this repository. That default used to reach PostgREST, storage and auth.
  it("never defaults a secret to a published constant", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).not.toContain("super-secret-jwt-token")
    expect(compose).not.toMatch(/\$\{JWT_SECRET:-/)
    expect(compose).not.toMatch(/\$\{POSTGRES_PASSWORD:-/)
  })

  it("composeDockerImageEnv maps pinned versions to SUPATYPE_*_IMAGE", () => {
    expect(composeDockerImageEnv(baseConfig)).toEqual({
      SUPATYPE_ENGINE_IMAGE: "supatype/schema-engine:v0.4.2",
      SUPATYPE_SERVER_IMAGE: `supatype/server:v${SERVER_MIN_FOR_WORKER_SECRET}`,
      SUPATYPE_POSTGRES_IMAGE: "supatype/postgres:17-latest",
    })
    const withoutVersions = { ...baseConfig }
    delete withoutVersions.versions
    expect(composeDockerImageEnv(withoutVersions)).toEqual({})
    expect(
      composeDockerImageEnv({
        ...baseConfig,
        database: { provider: "docker", image: "supatype/postgres:custom" },
      }),
    ).toEqual({
      SUPATYPE_ENGINE_IMAGE: "supatype/schema-engine:v0.4.2",
      SUPATYPE_SERVER_IMAGE: `supatype/server:v${SERVER_MIN_FOR_WORKER_SECRET}`,
      SUPATYPE_POSTGRES_IMAGE: "supatype/postgres:custom",
    })
  })

  it("isRegistryPullableImageRef accepts semver and latest tags", () => {
    expect(isRegistryPullableImageRef("supatype/server:latest")).toBe(true)
    expect(isRegistryPullableImageRef("supatype/schema-engine:v0.4.2")).toBe(true)
    expect(isRegistryPullableImageRef("supatype/postgres:17-latest")).toBe(true)
    expect(isRegistryPullableImageRef("supatype/postgres:17-20.0.0")).toBe(true)
    expect(isRegistryPullableImageRef("supatype/control-plane:local")).toBe(false)
    expect(isRegistryPullableImageRef("supatype/server:keepsake-local")).toBe(false)
  })


  // Where the project, kong.yml and s3.json are mounted from is pinned in
  // self-host-compose-mounts.test.ts: absolute host paths, so a hand-run compose agrees (SA3).

  it("devLocal compose omits the production ports", () => {
    const compose = renderSelfHostCompose(baseConfig, process.cwd(), { devLocal: true })
    expect(compose).not.toContain('"5432:5432"')
    expect(compose).not.toContain('"9999:9999"')
    expect(compose).toContain("${SUPATYPE_KONG_PORT:-18473}:8000")
  })

  /**
   * The database is reachable from this machine, always.
   *
   * It used to be published in dev only when something was known to need it, which meant a
   * fresh project had a database nothing on the host could reach: `supatype seed` resolves a
   * connection string and the engine connects over TCP, so the first seed got ECONNREFUSED
   * and the remedy was an environment variable nobody had reason to know about.
   */
  it("devLocal compose publishes the database on loopback", () => {
    const compose = renderSelfHostCompose(baseConfig, process.cwd(), { devLocal: true })
    expect(compose).toContain("127.0.0.1:${SUPATYPE_DEV_DB_PORT:-54329}:5432")
  })

  /** Loopback, so it is reachable from here and from nowhere else. */
  it("devLocal never publishes the database beyond this machine", () => {
    const compose = renderSelfHostCompose(baseConfig, process.cwd(), { devLocal: true })
    const dbPorts = compose
      .split("\n")
      .filter((line) => line.includes(":5432"))
      .filter((line) => line.trim().startsWith("-"))
    expect(dbPorts.length).toBeGreaterThan(0)
    for (const line of dbPorts) expect(line).toContain("127.0.0.1:")
  })

  it("an engine override no longer decides whether the database is published", () => {
    const withOverride = renderSelfHostCompose(
      { ...baseConfig, overrides: { engine: "/tmp/supatype-engine" } },
      process.cwd(),
      { devLocal: true },
    )
    const without = renderSelfHostCompose(baseConfig, process.cwd(), { devLocal: true })
    expect(withOverride).toContain("127.0.0.1:${SUPATYPE_DEV_DB_PORT:-54329}:5432")
    expect(without).toContain("127.0.0.1:${SUPATYPE_DEV_DB_PORT:-54329}:5432")
    expect(withOverride).not.toContain('"5432:5432"')
  })

  it("devLocal proxy upstream rewrites localhost to host.docker.internal", () => {
    const compose = renderSelfHostCompose(
      { ...baseConfig, app: { mode: "proxy", upstream: "http://127.0.0.1:4321" } },
      process.cwd(),
      { devLocal: true },
    )
    expect(compose).toContain("SUPATYPE_APP_UPSTREAM: http://host.docker.internal:4321")
  })

  it("devLocal compose injects SUPATYPE_VITE_DEV_URL when app.vite_dev_url is set", () => {
    const compose = renderSelfHostCompose(
      {
        ...baseConfig,
        app: { mode: "static", static_dir: "./dist", vite_dev_url: "http://127.0.0.1:5173" },
      },
      process.cwd(),
      { devLocal: true },
    )
    expect(compose).toContain("SUPATYPE_VITE_DEV_URL: http://host.docker.internal:5173")
  })

  it("devLocal compose omits studio container when overrides.studio is set", () => {
    const compose = renderSelfHostCompose(
      { ...baseConfig, overrides: { studio: "../supatype/packages/studio" } },
      process.cwd(),
      { devLocal: true },
    )
    expect(compose).not.toContain("\n  studio:\n")
    expect(compose).not.toContain("depends_on:\n      - server\n      - studio")
  })

  it("devLocal kong routes studio to host Vite when overrides.studio is set", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-studio-host-"))
    try {
      writeSelfHostCompose(
        dir,
        { ...baseConfig, overrides: { studio: "../supatype/packages/studio" } },
        { devLocal: true },
      )
      const kong = readFileSync(join(dir, ".supatype", "self-host", "kong.yml"), "utf8")
      expect(kong).toContain("http://host.docker.internal:3002")
      expect(kong).not.toContain("http://studio:3002")
      expect(kong).toContain("strip_path: false")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("manifest switches functions on, because the compose file always runs a worker", () => {
    // The generated compose file starts a `functions-worker` and hands the server
    // SUPATYPE_FUNCTIONS_WORKER_URL, while the manifest beside it said functions were disabled. The
    // server reads the manifest, so every function 404'd in a stack that was running a worker for
    // them. Docker `supatype dev` renders this same file, so one flag broke both paths.
    const dir = mkdtempSync(join(tmpdir(), "supatype-fn-manifest-"))
    try {
      writeSelfHostCompose(dir, baseConfig)
      const compose = readFileSync(join(dir, ".supatype", "self-host", "docker-compose.yml"), "utf8")
      expect(compose).toContain("  functions-worker:")
      expect(compose).toContain("SUPATYPE_FUNCTIONS_WORKER_URL: http://functions-worker:8001")

      const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
      expect(manifest).not.toHaveProperty("functions_enabled")
      expect(manifest["services"]).toMatchObject({ functions: { enabled: true } })
      expect(manifest["functions_worker_url"]).toBe("http://functions-worker:8001")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("repairs a manifest written by an older CLI without touching its other keys", () => {
    // Regenerating the compose file is the obvious fix to try, so it has to work: without the
    // repair, only brand-new projects get functions and an existing stack stays broken.
    const dir = mkdtempSync(join(tmpdir(), "supatype-fn-repair-"))
    try {
      mkdirSync(join(dir, ".supatype"), { recursive: true })
      writeFileSync(
        join(dir, ".supatype", "manifest.json"),
        JSON.stringify({ schema: "tenant_7", postgrest_url: "http://pg:3000", functions_enabled: false }),
        "utf8",
      )

      writeSelfHostCompose(dir, baseConfig)

      const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
      expect(manifest).not.toHaveProperty("functions_enabled")
      expect(manifest["services"]).toMatchObject({ functions: { enabled: true } })
      expect(manifest["functions_worker_url"]).toBe("http://functions-worker:8001")
      // Values `push` put there survive: the schema is not "public" and must stay as found.
      expect(manifest["schema"]).toBe("tenant_7")
      expect(manifest["postgrest_url"]).toBe("http://pg:3000")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("routes realtime, functions and storage to the stack's own services after native dev ran", () => {
    // Local test D: native dev records its realtime on 127.0.0.1 and drops the worker URL. Docker
    // dev then repaired only the functions flag, so the server proxied every subscription to a
    // host port nothing in the stack listened on and realtime answered 502. Round 3 N2: the same
    // for native's storage service, so every /storage/v1 call answered 502.
    const dir = mkdtempSync(join(tmpdir(), "supatype-native-to-docker-"))
    try {
      mkdirSync(join(dir, ".supatype"), { recursive: true })
      writeFileSync(
        join(dir, ".supatype", "manifest.json"),
        JSON.stringify({
          schema: "public",
          realtime_enabled: true,
          realtime_url: "http://127.0.0.1:18493",
          functions_enabled: true,
          functions_worker_url: "http://127.0.0.1:18494",
          storage_url: "http://127.0.0.1:18495",
        }),
        "utf8",
      )

      writeSelfHostCompose(dir, baseConfig)

      const manifest = parseJsonAs(readFileSync(join(dir, ".supatype", "manifest.json"), "utf8"), isJsonObject)
      expect(manifest).not.toHaveProperty("realtime_enabled")
      expect(manifest["services"]).toMatchObject({ realtime: { enabled: true } })
      expect(manifest["realtime_url"]).toBe("http://realtime:4000")
      expect(manifest).not.toHaveProperty("functions_enabled")
      expect(manifest["services"]).toMatchObject({ functions: { enabled: true } })
      expect(manifest["functions_worker_url"]).toBe("http://functions-worker:8001")
      expect(manifest["storage_url"]).toBe("http://storage:5000")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("leaves a project with no functions or hooks with no hooks directory and an empty functions one", () => {
    // The server binds the functions directory writable (function secrets are written into it), and
    // a bind whose host path is missing is refused when the stack starts, so the directory is made.
    // It stays empty: an empty one is not scaffolded into (`_shared/`, Deno types, a root tsconfig
    // exclude), so a project with no functions still gets none of that. The worker mounts the whole
    // project and treats a missing hooks root as nothing to serve.
    const dir = mkdtempSync(join(tmpdir(), "supatype-no-fn-"))
    try {
      writeSelfHostCompose(dir, baseConfig)
      expect(readdirSync(join(dir, "functions"))).toEqual([])
      expect(existsSync(join(dir, "hooks"))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("maps host.docker.internal, so a host proxy works on Linux too", () => {
    // Docker Desktop resolves this name; Linux does not unless it is mapped. A project proxying
    // the site or Studio to something on the host therefore worked on macOS and Windows and
    // failed on Linux, with the gateway reaching nothing and no error naming the cause.
    const compose = renderSelfHostCompose(baseConfig, process.cwd(), { devLocal: true })
    for (const service of ["server", "kong"]) {
      expect(serviceBlock(compose, service), service).toContain(
        '- "host.docker.internal:host-gateway"',
      )
    }
  })

  it("publishes the database when a port is asked for", () => {
    // In dev the port is published only when something on the host needs it, which is normally a
    // host engine build. Naming a port is the same request: without this the number was honoured
    // and the port never existed, so anything connecting over TCP got ECONNREFUSED.
    const dir = mkdtempSync(join(tmpdir(), "supatype-dbport-"))
    try {
      writeFileSync(join(dir, ".env"), "SUPATYPE_DEV_DB_PORT=54329\n")
      const compose = renderSelfHostCompose(baseConfig, dir, { devLocal: true })
      // The number stays a compose variable so Docker resolves it; what changes is that the
      // ports block exists at all.
      expect(serviceBlock(compose, "db")).toContain("ports:")
      expect(serviceBlock(compose, "db")).toContain("SUPATYPE_DEV_DB_PORT")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("leaves the database unpublished when nothing asked for it", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-dbport-"))
    try {
      writeFileSync(join(dir, ".env"), "ANON_KEY=x\n")
      expect(serviceBlock(renderSelfHostCompose(baseConfig, dir, { devLocal: true }), "db"))
        .not.toContain("5432:5432")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // STUDIO_OPEN_DEV made the server's Studio proxy admit unauthenticated requests as the service
  // role, and dev allows every CORS origin, so any page in the developer's browser could use it.
  // The server no longer has the switch; neither mode may write it.
  it.each([
    ["dev", { devLocal: true }],
    ["production", {}],
  ] as const)("%s compose does not set STUDIO_OPEN_DEV", (_mode, options) => {
    const compose = renderSelfHostCompose(baseConfig, process.cwd(), options)
    expect(compose).not.toContain("STUDIO_OPEN_DEV")
  })

  it("self-host studio SUPATYPE_CLOUD_JSON omits serviceRoleKey", () => {
    const compose = renderSelfHostCompose(baseConfig)
    const match = compose.match(/SUPATYPE_CLOUD_JSON: '([^']+)'/)
    expect(match).not.toBeNull()
    const parsed = parseJsonAs(match![1]!, isJsonObject)
    expect(parsed).toHaveProperty("url")
    expect(parsed).toHaveProperty("anonKey")
    expect(parsed).not.toHaveProperty("serviceRoleKey")
  })

  it("self-host compose runs per-project functions-worker and proxies via server", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).toContain("\n  functions-worker:\n")
    expect(compose).toContain("SUPATYPE_FUNCTIONS_WORKER_URL: http://functions-worker:8001")
    expect(compose).toContain("SUPATYPE_FUNCTIONS_ROOT: /project/functions")
    expect(compose).toContain("SUPATYPE_URL: http://kong:8100")
    expect(compose).not.toContain("deploy/functions")
    expect(compose).not.toContain("supatype-functions")
  })

  it("app config updater writes proxy mode intent", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-app-config-"))
    try {
      const configPath = join(dir, "supatype.config.ts")
      writeFileSync(
        configPath,
        `export default {
  project: { name: "x" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: {
    mode: "none",
    // mode: "static", static_dir: "./dist",
    // mode: "proxy", upstream: "http://localhost:3000",
  },
  versions: { engine: "0", server: "0", postgres: "0", deno: "0" },
}
`,
        "utf8",
      )
      updateAppConfigInProject(dir, { mode: "proxy", upstream: "http://localhost:7777" })
      const next = readFileSync(configPath, "utf8")
      expect(next).toContain(`mode: "proxy"`)
      expect(next).toContain(`upstream: "http://localhost:7777"`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("app config updater handles defineConfig wrappers", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-app-config-"))
    try {
      const configPath = join(dir, "supatype.config.ts")
      writeFileSync(
        configPath,
        `import { defineConfig } from "@supatype/cli"

export default defineConfig({
  project: { name: "x" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: { mode: "none" },
  versions: { engine: "0", server: "0", postgres: "0", deno: "0" },
})
`,
        "utf8",
      )
      updateAppConfigInProject(dir, { mode: "static", staticDir: "./site" })
      const next = readFileSync(configPath, "utf8")
      expect(next).toContain(`mode: "static"`)
      expect(next).toContain(`static_dir: "./site"`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("app config updater inserts app block when missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-app-config-"))
    try {
      const configPath = join(dir, "supatype.config.ts")
      writeFileSync(
        configPath,
        `export default {
  project: { name: "x" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  versions: { engine: "0", server: "0", postgres: "0", deno: "0" },
}
`,
        "utf8",
      )
      updateAppConfigInProject(dir, { mode: "none" })
      const next = readFileSync(configPath, "utf8")
      expect(next).toContain("app:")
      expect(next).toContain(`mode: "none"`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("app config updater preserves unrelated app keys", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-app-config-"))
    try {
      const configPath = join(dir, "supatype.config.ts")
      writeFileSync(
        configPath,
        `export default {
  project: { name: "x" },
  database: { provider: "docker" },
  server: { mode: "dev" },
  app: {
    mode: "proxy",
    upstream: "http://localhost:3000",
    headers: { "x-feature": "on" },
  },
  versions: { engine: "0", server: "0", postgres: "0", deno: "0" },
}
`,
        "utf8",
      )
      updateAppConfigInProject(dir, { mode: "proxy", upstream: "http://localhost:8080" })
      const next = readFileSync(configPath, "utf8")
      expect(next).toContain(`upstream: "http://localhost:8080"`)
      expect(next).toContain(`headers`)
      expect(next).toContain(`"x-feature"`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("server config updater sets standalone mode, domain, and tls (preserving other keys)", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-server-config-"))
    try {
      const configPath = join(dir, "supatype.config.ts")
      writeFileSync(
        configPath,
        `import { defineConfig } from "@supatype/cli"

export default defineConfig({
  project: { name: "x" },
  database: { provider: "docker" },
  server: { mode: "dev", port: 54321 },
  app: { mode: "none" },
})
`,
        "utf8",
      )
      updateServerConfigInProject(dir, { domain: "demo.supatype.com", tlsEmail: "hello@supatype.com" })
      const next = readFileSync(configPath, "utf8")
      expect(next).toContain(`mode: "standalone"`)
      expect(next).toContain(`domain: "demo.supatype.com"`)
      expect(next).toContain(`tls: { email: "hello@supatype.com", provider: "kong" }`)
      expect(next).toContain(`port: 54321`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("server config updater is idempotent and overwrites a prior domain/email", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-server-config-"))
    try {
      const configPath = join(dir, "supatype.config.ts")
      writeFileSync(
        configPath,
        `export default {
  project: { name: "x" },
  database: { provider: "docker" },
  server: { mode: "standalone", domain: "old.example.com", tls: { email: "old@example.com", provider: "kong" } },
  app: { mode: "none" },
}
`,
        "utf8",
      )
      updateServerConfigInProject(dir, { domain: "new.supatype.com", tlsEmail: "new@supatype.com" })
      const next = readFileSync(configPath, "utf8")
      expect(next).toContain(`domain: "new.supatype.com"`)
      expect(next).toContain(`email: "new@supatype.com"`)
      expect(next).not.toContain("old.example.com")
      expect(next).not.toContain("old@example.com")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("writes self-host compose artifacts under .supatype/self-host", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-compose-"))
    try {
      const out = writeSelfHostCompose(dir, { ...baseConfig, app: { mode: "none" } })
      expect(out.composePath).toContain(".supatype")
      expect(readFileSync(out.composePath, "utf8")).toContain("services:")
      expect(readFileSync(out.kongPath, "utf8")).toContain("/rest/v1/")
      const compose = readFileSync(out.composePath, "utf8")
      // baseConfig pins postgres "17.2", which runs the major's latest.
      expect(compose).toContain("${SUPATYPE_POSTGRES_IMAGE:-supatype/postgres:17-latest}")
      expect(compose).toContain(`\${SUPATYPE_SERVER_IMAGE:-\${SUPATYPE_AUTH_IMAGE:-${RELEASE_IMAGES.server}}}`)
      expect(compose).toContain(`\${SUPATYPE_STORAGE_IMAGE:-${RELEASE_IMAGES.storage}}`)
      expect(compose).toContain(`\${SUPATYPE_STUDIO_IMAGE:-${RELEASE_IMAGES.studio}}`)
      // SeaweedFS is the object store, and the only one: MinIO's community edition is archived and
      // its image was withdrawn, so a stack that still named it could not start at all.
      expect(compose).toContain("  seaweedfs:")
      expect(compose).toContain("S3_ENDPOINT: http://seaweedfs:8333")
      expect(compose).not.toContain("minio")
      expect(compose).toContain("SUPATYPE_POSTGREST_URL: http://postgrest:3000")
      expect(compose).toContain("unified gateway")
      const kong = readFileSync(out.kongPath, "utf8")
      expect(kong).toContain("http://server:9999")
      expect(kong).toContain("/graphql/v1")
      expect(kong).not.toContain("http://postgrest:3000/rpc/graphql")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("offers functions a database URL, off unless the operator sets one", () => {
    // `ctx.dbUrl` is read from SUPATYPE_DB_URL by the worker, and the generated compose never set
    // it, so the field was permanently undefined on self-host: a function reaching for it got no
    // value and nothing to explain why.
    const dir = mkdtempSync(join(tmpdir(), "supatype-compose-"))
    try {
      const compose = readFileSync(
        writeSelfHostCompose(dir, { ...baseConfig, app: { mode: "none" } }).composePath,
        "utf8",
      )
      const worker = serviceBlock(compose, "functions-worker")

      // Passed through, so the capability is reachable at all.
      expect(worker).toContain("SUPATYPE_DB_URL:")
      // Empty by default. The worker treats an empty value as absent, so `ctx.dbUrl` stays
      // undefined until somebody opts in.
      expect(worker).toContain("SUPATYPE_DB_URL: ${SUPATYPE_FUNCTIONS_DB_URL:-}")
      // And its own variable, not the project's owner DSN. Interpolating DATABASE_URL here would
      // give every function a connection that bypasses access rules, masking and hooks.
      expect(worker).not.toContain("SUPATYPE_DB_URL: ${DATABASE_URL")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("starts storage only once the object store is answering", () => {
    // seaweedfs had no healthcheck and nothing depended on it, so compose started it alongside
    // storage. Storage then accepted a bucket creation before seaweedfs was listening, every
    // bucket in the schema failed with `connect ECONNREFUSED <ip>:8333`, and the metadata row was
    // written anyway so a later push looked fine. Measured on a live stack: seaweedfs started
    // twelve minutes after storage with RestartCount 0.
    //
    // It lands on the first push after a stack comes up, which is the first push anyone runs.
    const dir = mkdtempSync(join(tmpdir(), "supatype-compose-"))
    try {
      const out = writeSelfHostCompose(dir, { ...baseConfig, app: { mode: "none" } })
      const compose = readFileSync(out.composePath, "utf8")

      // Sliced to one service, because `seaweedfs` and `service_healthy` both appear elsewhere in
      // this file and a whole-document substring match would pass on either.
      const storage = serviceBlock(compose, "storage")
      expect(storage).toContain("depends_on:")
      expect(storage).toMatch(/seaweedfs:\s*\n\s*condition: service_healthy/)
      // Still waits for the database. The fix must not swap one dependency for another.
      expect(storage).toMatch(/db:\s*\n\s*condition: service_healthy/)

      // `service_healthy` is only meaningful if the service defines health. Without it compose
      // refuses to start the stack at all, which is a worse failure than the race.
      expect(serviceBlock(compose, "seaweedfs")).toContain("healthcheck:")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it("renders SeaweedFS with its identities and its own volume", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-seaweed-"))
    try {
      const out = writeSelfHostCompose(dir, { ...baseConfig, app: { mode: "none" } })
      const compose = readFileSync(out.composePath, "utf8")

      expect(compose).toContain("  seaweedfs:")
      // The storage service has to be pointed at the server that is actually running. Getting this
      // wrong renders a stack that starts cleanly and fails on the first upload.
      expect(compose).toContain("S3_ENDPOINT: http://seaweedfs:8333")
      expect(compose).toContain("-s3.config=/etc/seaweedfs/s3.json")
      expect(compose).toContain(`source: ${JSON.stringify(composeHostPath(out.s3ConfigPath))}\n        target: /etc/seaweedfs/s3.json`)
      expect(compose).toContain("  storage-data:")

      // Same credentials in both halves, checked rather than assumed: a mismatch here does not
      // fail at start, it fails at the first upload, which is a much worse place to find it.
      const isCredential = isShape({ accessKey: isString, secretKey: isString })
      const isS3Config = isShape({ identities: isArrayOf(isShape({ name: isString, credentials: isArrayOf(isCredential) })) })
      const identities = parseJsonAs(readFileSync(out.s3ConfigPath, "utf8"), isS3Config)
      // The storage service reads the pair from `.env`, which s3.json was rendered from.
      const credential = identities.identities[0]?.credentials[0]
      const env = readEnvFile(dir)
      expect(credential).toEqual({ accessKey: env[OBJECT_STORE_ACCESS_KEY_ENV], secretKey: env[OBJECT_STORE_SECRET_KEY_ENV] })
      expect(compose).toContain(`S3_ACCESS_KEY: \${${OBJECT_STORE_ACCESS_KEY_ENV}:?`)
      expect(compose).toContain(`S3_SECRET_KEY: \${${OBJECT_STORE_SECRET_KEY_ENV}:?`)

      // No anonymous identity: a bucket is public because of its policy, not because the server is.
      expect(identities.identities.map((i) => i.name)).not.toContain("anonymous")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  const tlsConfig: SupatypeProjectConfig = {
    ...baseConfig,
    server: { mode: "standalone", domain: "api.example.com", tls: { email: "ops@example.com" } },
  }

  it("self-host compose renders Kong TLS with the certificate store in Postgres", () => {
    const compose = renderSelfHostCompose(unpinnedPostgres(tlsConfig))
    expect(compose).toContain('- "80:8000"')
    expect(compose).toContain('- "443:8443"')
    expect(compose).toContain("KONG_PROXY_LISTEN")
    expect(compose).toContain("https://api.example.com")
    expect(compose).not.toContain("HTTPS is off")
    // The cert store is the db container, which Kong now depends on instead of a sidecar.
    expect(compose).toContain("SUPATYPE_VALKEY_ADDR: db:6379")
    expect(compose).not.toContain("\n  valkey:\n")
  })

  it("self-host compose renders Kong TLS + Valkey where the project keeps the sidecar", () => {
    const compose = renderSelfHostCompose({ ...tlsConfig, cache: { provider: "valkey" } })
    expect(compose).toContain("\n  valkey:\n")
    expect(compose).toContain(VALKEY_IMAGE)
    expect(compose).toContain("- valkey")
    expect(compose).toMatch(/^\s{2}valkey-data:/m)
    expect(compose).toContain('- "443:8443"')
  })

  it("self-host compose includes Valkey and SUPATYPE_VALKEY_ADDR when it is the chosen provider", () => {
    const compose = renderSelfHostCompose({ ...baseConfig, cache: { provider: "valkey" } })
    expect(compose).toContain("\n  valkey:\n")
    expect(compose).toContain(VALKEY_IMAGE)
    expect(compose).toContain("SUPATYPE_VALKEY_ADDR: valkey:6379")
    expect(compose).toMatch(/^\s{2}valkey-data:/m)
  })

  it("self-host compose serves the keyspace from Postgres, which is what it does by default", () => {
    // Asserted without a `cache` section at all: the default is the behaviour, and a test that
    // only ever passed `provider: "pg_keyspace"` would go on passing after the default moved back.
    const compose = renderSelfHostCompose(unpinnedPostgres(baseConfig))
    // No second stateful service, and nothing left pointing at one.
    expect(compose).not.toContain("\n  valkey:\n")
    expect(compose).not.toContain(VALKEY_IMAGE)
    expect(compose).not.toMatch(/^\s{2}valkey-data:/m)
    expect(compose).not.toContain("      valkey:\n        condition: service_started")
    expect(compose).toContain("SUPATYPE_VALKEY_ADDR: db:6379")
    // Turned on from the environment, so the image owns its own preload list.
    // A copy of that list here would go stale the first time it gains a library.
    expect(compose).toContain('SUPATYPE_KEYSPACE_ENABLED: "1"')
    expect(compose).not.toContain("shared_preload_libraries")
    // Durable keys are rows in a database, and it has to be this one.
    expect(compose).toContain("SUPATYPE_KEYSPACE_DATABASE: ${POSTGRES_DB:-supatype}")
    // A cache by default, with certificates the one thing kept.
    expect(compose).toContain("SUPATYPE_KEYSPACE_DURABILITY: ephemeral")
    expect(compose).toContain('SUPATYPE_KEYSPACE_DURABILITY_OVERRIDES: "kong_acme:=durable"')
    // Shared memory is reserved at postmaster start whether or not it is used,
    // so an unsized keyspace is memory a small host does not have.
    expect(compose).toContain('SUPATYPE_KEYSPACE_KEYS: "200000"')
    expect(compose).toContain('SUPATYPE_KEYSPACE_RING_MB: "16"')
    expect(compose).toContain('SUPATYPE_KEYSPACE_ROWCACHE_MB: "64"')
    // Reachable to the compose network, not published: RESP on a public
    // interface is an unauthenticated read of every cached response.
    expect(compose).toMatch(/expose:\n\s+- "6379"/)
    expect(compose).not.toMatch(/- "\d+:6379"/)
  })

  it("self-host compose keeps the certificates durable whether or not TLS is on today", () => {
    // The override costs nothing while no key matches it, and turning TLS on
    // later should not need a database restart to make certificates safe.
    for (const tls of [false, true]) {
      const compose = renderSelfHostCompose({
        ...baseConfig,
        ...(tls
          ? { server: { ...baseConfig.server, mode: "standalone" as const, domain: "example.test", tls: { email: "ops@example.test" } } }
          : {}),
        cache: { provider: "pg_keyspace" },
      })
      expect(compose).toContain('SUPATYPE_KEYSPACE_DURABILITY_OVERRIDES: "kong_acme:=durable"')
    }
  })

  it("self-host compose keeps Valkey where the project asks for it", () => {
    // Selectable, not deprecated: a project that wrote this down keeps the sidecar, and the
    // Postgres it runs beside is left without a keyspace rather than quietly serving one too.
    const compose = renderSelfHostCompose({ ...baseConfig, cache: { provider: "valkey" } })
    expect(compose).toContain("\n  valkey:\n")
    expect(compose).not.toContain("SUPATYPE_KEYSPACE_ENABLED")
  })

  it("self-host compose serves the keyspace for a major.minor pin, which runs the major's latest", () => {
    // VK2: "17.2" runs supatype/postgres:17-latest, which honours the toggle, so the pin no longer
    // buys a Valkey sidecar. Exact pins before the toggle are covered in postgres-image.test.ts.
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).not.toContain("\n  valkey:\n")
    expect(compose).toContain('SUPATYPE_KEYSPACE_ENABLED: "1"')
  })

  it("self-host compose gives an external database Valkey, because nothing else can run", () => {
    // pg_keyspace is loaded through shared_preload_libraries, which is a property of a Postgres
    // this stack starts. The default has to resolve by itself here: an absent `cache.provider`
    // cannot mean the same thing beside a managed database and an unmanaged one.
    const compose = renderSelfHostCompose({
      ...unpinnedPostgres(baseConfig),
      database: { external: { url: "postgres://u:p@h:5432/d" } },
    })
    expect(compose).toContain("\n  valkey:\n")
    expect(compose).not.toContain("SUPATYPE_KEYSPACE_ENABLED")
  })

  it("self-host compose persists the named prefixes alongside the certificates", () => {
    const compose = renderSelfHostCompose({
      ...baseConfig,
      cache: { provider: "pg_keyspace", durablePrefixes: ["session:", "flag:"] },
    })
    expect(compose).toContain("SUPATYPE_KEYSPACE_DURABILITY: ephemeral")
    // ACME first: a project cannot displace it by naming prefixes of its own.
    expect(compose).toContain(
      'SUPATYPE_KEYSPACE_DURABILITY_OVERRIDES: "kong_acme:=durable, session:=durable, flag:=durable"',
    )
  })

  it("self-host compose stays plain HTTP with a discoverable hint when TLS is off", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).not.toContain('- "443:8443"')
    expect(compose).toContain("${SUPATYPE_KONG_PORT:-18473}:8000")
    expect(compose).toContain("HTTPS is off")
  })

  it("self-host compose does not enable TLS for a domain without an ACME email", () => {
    const compose = renderSelfHostCompose({
      ...baseConfig,
      server: { mode: "standalone", domain: "api.example.com" },
    })
    expect(compose).not.toContain('- "443:8443"')
  })

  it("writeSelfHostCompose emits a Kong acme plugin pointed at whichever RESP server runs", () => {
    // The certificates are the one thing in the keyspace that must survive a restart, so the host
    // Kong is told about has to be the one the stack actually started. Both directions asserted:
    // a mismatch here is a Kong that cannot store its certificate, found on the first renewal.
    for (const { cache, host } of [
      { cache: undefined, host: "db" },
      { cache: { provider: "valkey" as const }, host: "valkey" },
    ]) {
      const dir = mkdtempSync(join(tmpdir(), "supatype-tls-"))
      try {
        const out = writeSelfHostCompose(dir, { ...unpinnedPostgres(tlsConfig), ...(cache ? { cache } : {}) })
        const kong = readFileSync(out.kongPath, "utf8")
        expect(kong).toContain("name: acme")
        expect(kong).toContain('account_email: "ops@example.com"')
        expect(kong).toContain("tos_accepted: true")
        expect(kong).toContain('- "api.example.com"')
        expect(kong).toContain("storage: redis")
        expect(kong).toContain(`host: "${host}"`)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  it("kong declarative omits the acme plugin when no acme options are provided", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    expect(kong).not.toContain("name: acme")
  })

  it("writes default manifest when missing for compose", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-manifest-"))
    try {
      writeSelfHostCompose(dir, { ...baseConfig, app: { mode: "none" } })
      const manifest = readFileSync(join(dir, ".supatype", "manifest.json"), "utf8")
      expect(manifest).toContain("postgrest_url")
      expect(manifest).toContain("http://postgrest:3000")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

/**
 * The control plane secret, which only the gateway and the control plane may hold.
 *
 * The control plane shares the compose network with the functions worker, which runs user code.
 * It used to answer anybody on that network: a function could push a schema, deploy or delete
 * functions, or read their environment by calling it directly. The secret is what lets it answer
 * the gateway alone, so it is worth nothing if any other service is handed it.
 */
describe("control plane secret", () => {
  const SECRET_VAR = CONTROL_PLANE_SECRET_ENV

  /** Every service in the rendered file, by name. */
  function services(compose: string): string[] {
    return [...composeServiceBlocks(compose).keys()]
  }

  /** A throwaway project dir whose `.env` starts as `env`, removed afterwards. */
  function withProject(env: string, body: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "supatype-compose-"))
    try {
      writeFileSync(join(dir, ".env"), env, "utf8")
      body(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }

  const readEnv = (dir: string): string => readFileSync(join(dir, ".env"), "utf8")
  const secretIn = (env: string): string | undefined =>
    new RegExp(`^${SECRET_VAR}=(.+)$`, "m").exec(env)?.[1]

  for (const devLocal of [false, true]) {
    it(`is given to the server and the control plane and no other service (devLocal ${devLocal})`, () => {
      const compose = renderSelfHostCompose(baseConfig, undefined, { devLocal })
      const holders = services(compose).filter((name) => serviceBlock(compose, name).includes(SECRET_VAR))

      expect(services(compose)).toContain("functions-worker")
      expect(holders.sort()).toEqual(["control-plane", "server"])
      for (const name of holders) {
        // Required, never defaulted: a control plane started without it would answer nobody,
        // and compose should say why rather than start it.
        expect(serviceBlock(compose, name)).toContain(
          `${SECRET_VAR}: \${${SECRET_VAR}:?${SECRET_VAR} is missing from .env}`,
        )
      }
    })
  }

  it("is generated into .env when a project has none, and then left alone", () => {
    withProject("JWT_SECRET=kept\n", (dir) => {
      writeSelfHostCompose(dir, baseConfig)
      const first = readEnv(dir)

      expect(first).toContain("JWT_SECRET=kept")
      expect(secretIn(first)?.length ?? 0).toBeGreaterThanOrEqual(43)

      // Stable: a second render must not rotate it, or every render would restart the stack.
      writeSelfHostCompose(dir, baseConfig)
      expect(readEnv(dir)).toBe(first)
    })
  })

  // A project whose .env predates the data login must keep working with no manual step: every compose
  // command writes the password, and the file still renders if one does not.
  it("generates the data login's password into an .env that lacks it, once", () => {
    withProject("JWT_SECRET=kept\n", (dir) => {
      writeSelfHostCompose(dir, baseConfig)
      const first = /^SUPATYPE_MCP_DATA_PASSWORD=(.+)$/m.exec(readEnv(dir))?.[1]
      expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
      writeSelfHostCompose(dir, baseConfig)
      expect(readEnv(dir).match(/SUPATYPE_MCP_DATA_PASSWORD=/g)).toHaveLength(1)
    })
  })

  it("does not require the data login's password to render, so an old .env still interpolates", () => {
    const compose = renderSelfHostCompose(baseConfig)
    expect(compose).not.toMatch(/SUPATYPE_MCP_DATA_PASSWORD:\?/)
    expect(compose).toContain("SUPATYPE_MCP_DATA_PASSWORD:-}")
  })

  it("keeps a secret the project already has", () => {
    const env = `JWT_SECRET=kept\n${SECRET_VAR}=operator-chosen-value\n${OBJECT_STORE_ACCESS_KEY_ENV}=key\n${OBJECT_STORE_SECRET_KEY_ENV}=secret\nSUPATYPE_KEYSPACE_PASSWORD=kept-too\nSUPATYPE_FORWARDING_SECRET=kept-as-well\nSUPATYPE_MCP_GATEWAY_KEY=kept-also\nSUPATYPE_MCP_DATA_PASSWORD=kept-data\nSUPATYPE_WORKER_SECRET=kept-worker\nDB_ENCRYPTION_KEY_ID=kept-id\nDB_ENCRYPTION_KEY=${"k".repeat(43)}\nDB_DECRYPTION_KEYS=kept-id:${"k".repeat(43)}\n`
    withProject(env, (dir) => {
      writeSelfHostCompose(dir, baseConfig)
      expect(readEnv(dir)).toBe(env)
    })
  })

  it("is different for every project", () => {
    const secrets = [0, 1].map(() => {
      let secret: string | undefined
      withProject("JWT_SECRET=x\n", (dir) => {
        writeSelfHostCompose(dir, baseConfig)
        secret = secretIn(readEnv(dir))
      })
      return secret
    })
    expect(secrets[0]).toBeDefined()
    expect(secrets[0]).not.toBe(secrets[1])
  })
})

describe("the nested write route", () => {
  const serviceOf = (kong: string, route: string): string => {
    const lines = kong.split("\n")
    const at = lines.findIndex((line) => line.includes(`name: ${route}`))
    return at === -1 ? "" : lines.slice(Math.max(0, at - 3), at + 12).join("\n")
  }

  it("is a route family in the split (dev) and the unified (self-host) specs", () => {
    for (const opts of [{}, { unifiedGateway: true }]) {
      const nested = runtimeRouteSpec(opts).find((route) => route.paths.includes("/nested/v1/"))
      expect(nested, JSON.stringify(opts)).toBeDefined()
      expect(nested?.stripPath).toBe(false)
    }
  })

  it("reaches the server gateway, as the REST route does on the unified stack", () => {
    const kong = buildKongDeclarative({ unifiedGateway: true })
    expect(serviceOf(kong, "nested-v1")).toContain("http://server:9999")
    expect(serviceOf(kong, "nested-v1")).toContain("/nested/v1/")
  })

  it("reaches the server, not PostgREST, on the dev stack", () => {
    const kong = buildKongDeclarative({})
    expect(serviceOf(kong, "nested-v1")).toContain("http://server:9999")
    expect(serviceOf(kong, "nested-v1")).not.toContain("postgrest")
  })

  it("is in the kong file the self-host compose renders", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-compose-nested-"))
    try {
      const out = writeSelfHostCompose(dir, { ...baseConfig, app: { mode: "none" } })
      expect(readFileSync(out.kongPath, "utf8")).toContain("/nested/v1/")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
