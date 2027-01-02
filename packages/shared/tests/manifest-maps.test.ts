import { describe, expect, it } from "vitest"
import type { ErasureMap, IntegrationMap, SourceMap } from "@supatype/types"
import { applyManifestMaps, checkDeployMaps, childKind, flattenHookSource, isCacheMap, isHookDeployAnswer, isHookDeployBody, isHookMap, isChild, isMcpAppMap, isMcpChild, isModelMap, isScheduleMap, isEmailMap, isSiteRebuildMap, isSiteRebuildTargetMap, isTableMap, unflattenHookSource, type HookDeployBody, type ManifestChild, type ManifestMcpApp, type ManifestMcpChild, type ManifestMcpModel, type ManifestMcpTool } from "../src/index.js"

/**
 * The CLI and the self-host control plane write the manifest's maps and read the hook deploy body;
 * each had its own copy until both drew them from here.
 */
describe("applyManifestMaps", () => {
  it("sets a map, removes an empty one, and leaves one not given", () => {
    const manifest: Record<string, unknown> = { functions_enabled: true, validators: { t: { c: { function: "v" } } }, cache: { t: { enabled: true } } }
    const changed = applyManifestMaps(manifest, { hooks: { t: { beforeChange: { function: "h" } } }, cache: {} })
    expect(changed).toBe(true)
    expect(manifest).toEqual({ functions_enabled: true, validators: { t: { c: { function: "v" } } }, hooks: { t: { beforeChange: { function: "h" } } } })
  })

  it("says nothing changed when every map is already there", () => {
    const manifest: Record<string, unknown> = { hooks: { t: { beforeChange: { function: "h" } } } }
    expect(applyManifestMaps(manifest, { hooks: { t: { beforeChange: { function: "h" } } }, validators: {} })).toBe(false)
  })
})

describe("the hook deploy contract", () => {
  it("flattens a handler's adapter import and puts it back", () => {
    const source = 'import { hook } from "../_supatype/hooks.ts"\nexport default hook(() => ({}))\n'
    expect(flattenHookSource(source)).toContain('from "./_supatype-hooks.ts"')
    expect(unflattenHookSource(flattenHookSource(source))).toBe(source)
  })

  it("reads a body, and maps whose entries name their function", () => {
    expect(isHookDeployBody({ handlers: [{ name: "h", source: "x" }], map: {} })).toBe(true)
    expect(isHookDeployBody({ handlers: [{ name: "h" }] })).toBe(false)
    expect(isHookMap({ t: { beforeChange: { function: "h", onUnavailable: "reject" } } })).toBe(true)
    expect(isHookMap({ t: { beforeChange: { timeout: 5 } } })).toBe(false)
    expect(isHookMap({ t: { afterChange: { function: "h", rowsPerCall: 250 } } })).toBe(true)
    expect(isHookMap({ t: { afterChange: { function: "h", rowsPerCall: "250" } } })).toBe(false)
    expect(isHookMap({ t: { afterChange: { function: "h", waitForLargeSaves: false } } })).toBe(true)
    expect(isHookMap({ t: { afterChange: { function: "h", waitForLargeSaves: "false" } } })).toBe(false)
    expect(isCacheMap({ t: { maxTtl: "60" } })).toBe(false)
  })

  it("reads a table map: per after-hook columns, restricted columns and the key", () => {
    const tables = { t: { columns: { afterChange: "all", afterDelete: "safe" }, restrictedColumns: ["secret"], primaryKey: ["id"] } }
    expect(isTableMap(tables)).toBe(true)
    // A missing event means "safe", so an entry need not name both.
    expect(isTableMap({ t: { columns: { afterChange: "all" }, restrictedColumns: [], primaryKey: ["id"] } })).toBe(true)
    expect(isTableMap({ t: { columns: { afterChange: "every" }, restrictedColumns: [], primaryKey: [] } })).toBe(false)
    expect(isTableMap({ t: { columns: {}, restrictedColumns: "secret", primaryKey: [] } })).toBe(false)
    expect(isTableMap({ t: { columns: {}, restrictedColumns: [], primaryKey: [1] } })).toBe(false)
    expect(isHookDeployBody({ handlers: [], map: {}, tables })).toBe(true)
  })

  it("reads a model map: label, versions and fields, each optional", () => {
    expect(isModelMap({ Post: { label: "Article", versions: true, fields: [{ name: "id", type: "uuid", required: true }, { name: "title", type: "text" }] } })).toBe(true)
    // An entry may say nothing: a manifest from before the map has no entry at all.
    expect(isModelMap({ Post: {} })).toBe(true)
    expect(isModelMap({ Post: { versions: "yes" } })).toBe(false)
    expect(isModelMap({ Post: { fields: [{ name: "id" }] } })).toBe(false)
    expect(isModelMap({ Post: { fields: [{ name: "id", type: "uuid", required: 1 }] } })).toBe(false)
    expect(isHookDeployBody({ handlers: [], map: {}, models: { Post: {} } })).toBe(true)
  })

  it("reads the children of a model entry, each of the shape the mcp_app model carries", () => {
    const child = { field: "fields", table: "interface_field", schema: "public", foreign_key: ["interface_id"], references: ["id"], ops: ["create", "update"], max: 50 }
    expect(isModelMap({ Interface: { children: [child] } })).toBe(true)
    expect(isModelMap({ Interface: { children: [{ ...child, ops: ["publish"] }] } })).toBe(false)
    expect(isModelMap({ Interface: { children: [{ ...child, max: "50" }] } })).toBe(false)
    expect(isModelMap({ Interface: { children: "fields" } })).toBe(false)
    expect(isChild(child)).toBe(true)
    expect(isMcpChild).toBe(isChild)
  })

  it("reads the kind of a child, and takes a child with no kind as a has-many from an older manifest", () => {
    const child: ManifestChild = { field: "fields", table: "interface_field", schema: "public", foreign_key: ["interface_id"], references: ["id"], ops: ["create", "update"], max: 50 }
    expect(isChild({ ...child, kind: "hasMany" })).toBe(true)
    expect(isChild({ ...child, kind: "hasOne", max: 1 })).toBe(true)
    expect(isChild({ ...child, kind: "belongsTo" })).toBe(false)
    expect(isChild({ ...child, kind: 1 })).toBe(false)
    expect(isChild(child)).toBe(true)
    expect(childKind(child)).toBe("hasMany")
    expect(childKind({ ...child, kind: "hasOne" })).toBe("hasOne")
    expect(isModelMap({ Entity: { children: [{ ...child, kind: "hasOne", field: "detail", max: 1 }] } })).toBe(true)
  })

  it("reads the versions labels and include of a model entry, each of its type", () => {
    expect(isModelMap({ Entity: { versions: true, versions_labels: "semver", versions_include: ["detail", "fields"] } })).toBe(true)
    expect(isModelMap({ Entity: { versions_labels: "calver" } })).toBe(false)
    expect(isModelMap({ Entity: { versions_include: "detail" } })).toBe(false)
    expect(isModelMap({ Entity: { versions_include: [1] } })).toBe(false)
  })

  it("reads the table, primaryKey and drafts keys of a model entry, each of its type", () => {
    expect(isModelMap({ Post: { table: "posts", primaryKey: "code", drafts: true } })).toBe(true)
    expect(isModelMap({ Post: { table: 3 } })).toBe(false)
    expect(isModelMap({ Post: { primaryKey: ["org", "seat"] } })).toBe(true)
    expect(isModelMap({ Post: { primaryKey: [] } })).toBe(false)
    expect(isModelMap({ Post: { primaryKey: [1] } })).toBe(false)
    expect(isModelMap({ Post: { primaryKey: 3 } })).toBe(false)
    expect(isModelMap({ Post: { drafts: "yes" } })).toBe(false)
  })

  it("writes the model map beside the others, and removes it when empty", () => {
    const manifest: Record<string, unknown> = { hooks: { t: { afterChange: { function: "h" } } } }
    const models = { Post: { versions: true as const, fields: [{ name: "id", type: "uuid", required: true as const }] } }
    expect(applyManifestMaps(manifest, { models })).toBe(true)
    expect(manifest).toEqual({ hooks: { t: { afterChange: { function: "h" } } }, models })
    expect(applyManifestMaps(manifest, { models: {} })).toBe(true)
    expect(manifest).toEqual({ hooks: { t: { afterChange: { function: "h" } } } })
  })

  it("keeps the table map beside the hook map, never inside it", () => {
    const manifest: Record<string, unknown> = {}
    const tables = { t: { columns: { afterChange: "safe" as const }, restrictedColumns: [], primaryKey: ["id"] } }
    applyManifestMaps(manifest, { hooks: { t: { afterChange: { function: "h" } } }, tables })
    expect(manifest).toEqual({ hooks: { t: { afterChange: { function: "h" } } }, tables })
  })
})

/** Per-hook deploys: the body names hooks to keep, and the answer says which were kept or locked. */
describe("the per-hook deploy contract", () => {
  it("takes keep in the body, and refuses a keep that is not a list of names", () => {
    expect(isHookDeployBody({ handlers: [], map: {}, keep: ["a", "b"] })).toBe(true)
    expect(isHookDeployBody({ handlers: [], map: {}, keep: "a" })).toBe(false)
    expect(isHookDeployBody({ handlers: [], map: {}, keep: [1] })).toBe(false)
  })

  it("reads an answer with refused, kept and locked, and refuses one of the wrong shape", () => {
    expect(isHookDeployAnswer({ handlers: ["a"], tables: ["t"] })).toBe(true)
    expect(isHookDeployAnswer({ handlers: [], tables: [], refused: [{ name: "b", reason: "link" }], kept: ["b"], locked: ["c"], restarted: true })).toBe(true)
    expect(isHookDeployAnswer({ handlers: [], tables: [], refused: [{ name: "b" }] })).toBe(false)
    expect(isHookDeployAnswer({ tables: [] })).toBe(false)
  })
})

describe("the mcp_app map", () => {
  const field = { name: "id", type: "uuid", readable: true, writable: false, required: false, enum: null, description: null }
  const model: ManifestMcpModel = {
    model: "Task", schema: "public", table: "task", description: "A task", tool_prefix: "task",
    operations: ["read", "create"], key: ["id"], fields: [field], confirm_delete: true, versions: false,
  }
  const app: ManifestMcpApp = { enabled: true, dynamic_registration: true, disabled_operations: {}, models: [model] }

  it("reads the whole entry, with the optional name, instructions and consent_url", () => {
    expect(isMcpAppMap(app)).toBe(true)
    expect(isMcpAppMap({ ...app, name: "Acme", instructions: "Do things", consent_url: "https://a.example/c" })).toBe(true)
  })

  it("reads limits, and refuses one that is not a number", () => {
    expect(isMcpAppMap({ ...app, limits: { per_user_in_flight: 2, per_user_per_minute: 30, per_project_in_flight: 9 } })).toBe(true)
    expect(isMcpAppMap({ ...app, limits: { per_user_in_flight: "2" } })).toBe(false)
  })

  it("reads a model's upsert_key, and refuses one that is not a string", () => {
    expect(isMcpAppMap({ ...app, models: [{ ...model, upsert_key: "external_id" }] })).toBe(true)
    expect(isMcpAppMap({ ...app, models: [{ ...model, upsert_key: 3 }] })).toBe(false)
  })

  describe("tools", () => {
    const tool: ManifestMcpTool = {
      name: "entity_impact",
      description: "Which projects and tasks depend on an entity",
      backing: { kind: "sql", function: "supatype_mcp.entity_impact", args: [{ name: "entity_id", type: "uuid" }] },
      input: { type: "object", properties: { entity_id: { type: "string", format: "uuid" } }, required: ["entity_id"], additionalProperties: false },
      access: { kind: "any", rules: [{ kind: "role", roles: ["admin"] }, { kind: "not", rule: { kind: "public" } }, { kind: "logged_in" }] },
      read_only: true,
      destructive: false,
      confirm: false,
      max_output_bytes: 131072,
    }

    it("reads function and sql tools, and an app with none", () => {
      expect(isMcpAppMap({ ...app, tools: [tool, { ...tool, backing: { kind: "function", function: "summarise-week" } }] })).toBe(true)
      expect(isMcpAppMap({ ...app, tools: [] })).toBe(true)
      expect(isMcpAppMap(app)).toBe(true)
    })

    it("refuses a tool that is not whole", () => {
      const { max_output_bytes: _cap, ...partial } = tool
      expect(isMcpAppMap({ ...app, tools: [partial] })).toBe(false)
      expect(isMcpAppMap({ ...app, tools: "entity_impact" })).toBe(false)
    })

    it("refuses a backing of another kind, or a sql backing without its arguments", () => {
      expect(isMcpAppMap({ ...app, tools: [{ ...tool, backing: { kind: "rpc", function: "x" } }] })).toBe(false)
      expect(isMcpAppMap({ ...app, tools: [{ ...tool, backing: { kind: "sql", function: "supatype_mcp.x" } }] })).toBe(false)
    })

    it("refuses an access rule that is not one, at any depth", () => {
      expect(isMcpAppMap({ ...app, tools: [{ ...tool, access: { kind: "owner" } }] })).toBe(false)
      expect(isMcpAppMap({ ...app, tools: [{ ...tool, access: { kind: "any", rules: [{ kind: "owner" }] } }] })).toBe(false)
      expect(isMcpAppMap({ ...app, tools: [{ ...tool, access: { kind: "role", roles: "admin" } }] })).toBe(false)
    })

    it("refuses an input that is not an object schema", () => {
      expect(isMcpAppMap({ ...app, tools: [{ ...tool, input: { type: "string" } }] })).toBe(false)
    })
  })

  it("reads an empty map, which is how a push says off", () => {
    expect(isMcpAppMap({})).toBe(true)
  })

  it("refuses an operation that does not exist, a field of the wrong type and a partial entry", () => {
    expect(isMcpAppMap({ ...app, models: [{ ...model, operations: ["archive"] }] })).toBe(false)
    expect(isMcpAppMap({ ...app, models: [{ ...model, fields: [{ ...field, enum: "open" }] }] })).toBe(false)
    expect(isMcpAppMap({ enabled: true })).toBe(false)
  })

  it("takes disabled_operations as model to operations, or all", () => {
    expect(isMcpAppMap({ ...app, disabled_operations: { Task: ["delete"], "*": "all" } })).toBe(true)
    expect(isMcpAppMap({ ...app, disabled_operations: { Task: 3 } })).toBe(false)
  })

  it("is carried by the hook deploy body, and applied and removed like the other maps", () => {
    expect(isHookDeployBody({ handlers: [], mcp_app: app })).toBe(true)
    const manifest: Record<string, unknown> = {}
    expect(applyManifestMaps(manifest, { mcp_app: app })).toBe(true)
    expect(manifest["mcp_app"]).toEqual(app)
    expect(applyManifestMaps(manifest, { mcp_app: {} })).toBe(true)
    expect("mcp_app" in manifest).toBe(false)
  })
})

describe("the schedules map", () => {
  const nightly = { function: "nightly", timeout: 10000, cron: "0 3 * * *" }
  const poll = { function: "poll", timeout: 10000, every: 900 }

  it("takes an entry with exactly one of every and cron", () => {
    expect(isScheduleMap({ nightly, poll })).toBe(true)
    expect(isScheduleMap({ both: { ...poll, cron: "* * * * *" } })).toBe(false)
    expect(isScheduleMap({ neither: { function: "poll", timeout: 10000 } })).toBe(false)
  })

  it("refuses an entry with a missing function or timeout, or a field of the wrong type", () => {
    expect(isScheduleMap({ poll: { timeout: 10000, every: 900 } })).toBe(false)
    expect(isScheduleMap({ poll: { function: "poll", every: 900 } })).toBe(false)
    expect(isScheduleMap({ poll: { ...poll, every: "15m" } })).toBe(false)
    expect(isScheduleMap({ nightly: { ...nightly, cron: 3 } })).toBe(false)
  })

  it("is carried by the hook deploy body, and applied and removed like the other maps", () => {
    expect(isHookDeployBody({ handlers: [], schedules: { nightly, poll } })).toBe(true)
    const manifest: Record<string, unknown> = {}
    expect(applyManifestMaps(manifest, { schedules: { nightly, poll } })).toBe(true)
    expect(manifest["schedules"]).toEqual({ nightly, poll })
    expect(applyManifestMaps(manifest, { schedules: {} })).toBe(true)
    expect("schedules" in manifest).toBe(false)
  })
})

describe("the integrations, sources and erasure maps", () => {
  const integrations: IntegrationMap = { account: { name: "account", tenantPattern: "^[a-z0-9-]+$" } }
  const sources: SourceMap = {
    orders: { model: "Order", integration: "account", id: "id", columns: { id: "id" }, save: ["orders/create"], remove: [], map: { id: "id" } },
  }
  const erasure: ErasureMap = { customers: { subject: "id", personal: ["email"] } }

  it("writes each map as its own manifest key and removes an emptied one", () => {
    const manifest: Record<string, unknown> = { erasure: { old: { personal: [] } } }
    expect(applyManifestMaps(manifest, { integrations, sources, erasure: {} })).toBe(true)
    expect(manifest).toEqual({ integrations, sources })
  })

  it("leaves the keys alone when a push does not carry them", () => {
    const manifest: Record<string, unknown> = { integrations }
    expect(applyManifestMaps(manifest, { hooks: {} })).toBe(false)
    expect(manifest).toEqual({ integrations })
  })

  it("carries a connection's session block into the manifest untouched", () => {
    const session = { request: { method: "GET" as const, path: "/v1/account.json" }, claims: { "app_metadata.account_id": "account.id" } }
    const connection = {
      obtain: "static" as const,
      response: { key: "k", expiresIn: "e", renewal: "r", renewalExpiresIn: "re", scopes: "s" },
      baseUrl: "https://api.example.test",
      apply: { header: "Authorization", format: "Bearer {key}" },
      session,
    }
    const withSession: IntegrationMap = { account: { name: "account", connection } }
    const manifest: Record<string, unknown> = {}
    expect(applyManifestMaps(manifest, { integrations: withSession })).toBe(true)
    expect(manifest).toEqual({ integrations: withSession })
    expect(isHookDeployBody({ integrations: withSession })).toBe(true)
  })

  it("takes the three maps in a hook deploy body", () => {
    const body: HookDeployBody = { integrations, sources, erasure }
    expect(isHookDeployBody(body)).toBe(true)
  })
})

describe("ManifestMcpChild", () => {
  it("stays a name for ManifestChild", () => {
    const child: ManifestChild = { field: "fields", table: "t", schema: "public", foreign_key: ["a"], references: ["id"], ops: ["create"], max: 1 }
    const old: ManifestMcpChild = child
    expect(old).toBe(child)
  })
})

describe("the site_rebuild and site_rebuild_target maps", () => {
  const site_rebuild = { posts: { model: "Post", sites: "all" as const, visibleAt: "published_at" }, authors: { model: "Author", sites: "all" as const } }
  const site_rebuild_target = { kind: "github" as const, repo: "acme/site", event: "supatype-content", token: { env: "SITE_GITHUB_TOKEN" } }

  it("round trips through a deploy body and the guards", () => {
    const body: HookDeployBody = { site_rebuild, site_rebuild_target }
    const wire: unknown = JSON.parse(JSON.stringify(body))
    expect(isHookDeployBody(wire)).toBe(true)
    expect(checkDeployMaps(body)).toMatchObject({ site_rebuild, site_rebuild_target })
  })

  it("accepts a webhook target, a supatype target, and empty maps meaning none", () => {
    expect(isSiteRebuildTargetMap({ kind: "webhook", url: "https://ci.example.com/h", secret: { env: "S" } })).toBe(true)
    expect(isSiteRebuildTargetMap({ kind: "supatype" })).toBe(true)
    expect(isSiteRebuildTargetMap({})).toBe(true)
    expect(isSiteRebuildMap({})).toBe(true)
    const body: HookDeployBody = { site_rebuild_target: { kind: "supatype" } }
    expect(checkDeployMaps(body)).toMatchObject({ site_rebuild_target: { kind: "supatype" } })
  })

  it("accepts a webhook URL named by env, and refuses one that is neither a string nor { env }", () => {
    expect(isSiteRebuildTargetMap({ kind: "webhook", url: { env: "BUILD_HOOK" }, secret: { env: "S" } })).toBe(true)
    expect(isSiteRebuildTargetMap({ kind: "webhook", url: { env: 5 }, secret: { env: "S" } })).toBe(false)
    expect(isSiteRebuildTargetMap({ kind: "webhook", url: 5, secret: { env: "S" } })).toBe(false)
    const body: HookDeployBody = { site_rebuild_target: { kind: "webhook", url: { env: "BUILD_HOOK" }, secret: { env: "S" } } }
    expect(checkDeployMaps(body)).toMatchObject({ site_rebuild_target: { kind: "webhook", url: { env: "BUILD_HOOK" } } })
  })

  it("refuses a target that holds a secret value, a list of no sites and an unknown kind", () => {
    expect(isSiteRebuildTargetMap({ kind: "github", repo: "a/b", token: "ghp_x" })).toBe(false)
    expect(isSiteRebuildTargetMap({ kind: "supatype", repo: "a/b" })).toBe(false)
    expect(isSiteRebuildTargetMap({ kind: "ftp", url: "x" })).toBe(false)
    expect(isSiteRebuildMap({ posts: { model: "Post", sites: [] } })).toBe(false)
    const refused = checkDeployMaps({ site_rebuild_target: { kind: "github" } })
    expect("problem" in refused ? refused.problem : "").toContain("site_rebuild_target must be")
  })

  it("writes into the manifest and removes the key when empty", () => {
    const manifest: Record<string, unknown> = { site_rebuild_target }
    expect(applyManifestMaps(manifest, { site_rebuild, site_rebuild_target: {} })).toBe(true)
    expect(manifest).toEqual({ site_rebuild })
  })
})

describe("schema-declared webhooks", () => {
  const webhooks = {
    posts: {
      postEvents: {
        model: "Post",
        events: ["create", "update"] as ("create" | "update" | "delete")[],
        url: "https://example.com/hooks/posts",
        secret: { env: "POST_WEBHOOK_SECRET" },
      },
    },
  }

  it("accepts a webhook map in a deploy body and writes it into the manifest", () => {
    const body: HookDeployBody = { webhooks }
    const wire: unknown = JSON.parse(JSON.stringify(body))
    expect(isHookDeployBody(wire)).toBe(true)
    expect(checkDeployMaps(body)).toMatchObject({ webhooks })
    const manifest: Record<string, unknown> = {}
    expect(applyManifestMaps(manifest, { webhooks })).toBe(true)
    expect(manifest).toEqual({ webhooks })
    expect(applyManifestMaps(manifest, { webhooks: {} })).toBe(true)
    expect(manifest).toEqual({})
  })

  it("accepts an env-named URL and refuses malformed maps", () => {
    const envUrl = { ...webhooks, posts: { postEvents: { ...webhooks.posts.postEvents, url: { env: "POST_WEBHOOK_URL" } } } }
    expect(checkDeployMaps({ webhooks: envUrl })).toMatchObject({ webhooks: envUrl })
    expect(checkDeployMaps({ webhooks: { posts: { postEvents: { ...webhooks.posts.postEvents, events: [] } } } })).toHaveProperty("problem")
    expect(checkDeployMaps({ webhooks: { posts: { postEvents: { ...webhooks.posts.postEvents, secret: "whsec_value" } } } })).toHaveProperty("problem")
  })
})

describe("schema-declared emails", () => {
  const entry = { model: "Booking", events: ["update"] as Array<"create" | "update">, to: { column: "email" }, details: { name: "name" } }
  const emails = { booking: { confirmed: { ...entry, when: { status: "confirmed" } } } }

  it("accepts an email map in a deploy body and writes it into the manifest", () => {
    const body: HookDeployBody = { emails }
    expect(isHookDeployBody(body)).toBe(true)
    expect(checkDeployMaps(body)).toMatchObject({ emails })
    const manifest: Record<string, unknown> = {}
    expect(applyManifestMaps(manifest, { emails })).toBe(true)
    expect(manifest).toEqual({ emails })
    expect(applyManifestMaps(manifest, { emails: {} })).toBe(true)
    expect(manifest).toEqual({})
  })

  it("takes an env recipient and refuses delete, an empty event list and a literal address", () => {
    const map = (change: object): unknown => ({ booking: { made: { ...entry, ...change } } })
    expect(isEmailMap(map({ to: { env: "OWNER_EMAIL" } }))).toBe(true)
    expect(isEmailMap(map({ events: ["delete"] }))).toBe(false)
    expect(isEmailMap(map({ events: [] }))).toBe(false)
    expect(isEmailMap(map({ to: "someone@example.com" }))).toBe(false)
    expect(isEmailMap(map({ when: { status: ["a"] } }))).toBe(false)
    const condition = (status: unknown): boolean => isEmailMap(map({ when: { status } }))
    expect([{ neq: "a" }, { gt: 1, lt: 2 }, { in: ["a", 1, true] }, { empty: false }].map(condition)).toEqual([true, true, true, true])
    expect([{}, { gte: 1 }, { in: [] }, { gt: [1] }, { empty: "yes" }, null].map(condition)).toEqual([false, false, false, false, false, false])
    expect(isEmailMap(map({ perAddressPerDay: 1 }))).toBe(true)
    expect([0, -1, 1.5, "1", null].map((perAddressPerDay) => isEmailMap(map({ perAddressPerDay })))).toEqual([false, false, false, false, false])
    expect(checkDeployMaps({ emails: map({ events: [] }) })).toHaveProperty("problem")
  })
})
