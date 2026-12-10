/**
 * An admin document as the engine writes it, with one field for every widget the engine can emit,
 * the relation shapes it sends, a model with timestamps, a singleton, and a composite key. Written
 * from the engine's admin generator, so a field here has the keys the engine puts on it and no
 * others, except in {@link withExtraKeys}, which adds keys nothing here knows.
 *
 * Values that a project can keep private (roles, navigation, the project name, storage buckets,
 * publishing settings, hooks, indexes, constraints, versions, Studio keeps) are all present, so a
 * test can look for any of them in what is generated.
 */

function field(name: string, widget: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name,
    label: name.charAt(0).toUpperCase() + name.slice(1),
    widget,
    required: false,
    showInList: false,
    filterable: false,
    sortable: false,
    localized: false,
    ...extra,
  }
}

/** One field per widget the engine emits, in the order a schema would declare them. */
export const EVERY_WIDGET_FIELDS: Record<string, unknown>[] = [
  field("id", "uuid", { required: true, showInList: false, filterable: true, sortable: true }),
  field("title", "text", { required: true, showInList: true, filterable: true, sortable: true, validation: { maxLength: 120, minLength: 2 } }),
  field("email", "email", { showInList: true, filterable: true, sortable: true }),
  field("website", "url", { showInList: true }),
  field("slug", "slug", { options: { from: "title" }, validation: { maxLength: 80 } }),
  field("summary", "derivedText", { options: { sources: ["title"], multiline: true, template: "{title}\n" } }),
  field("brand", "color", { showInList: true, filterable: true, sortable: true }),
  field("body", "richtext", { localized: true, defaultLocale: "en" }),
  field("views", "number", { showInList: true, filterable: true, sortable: true, validation: { min: 0, max: 1000000 } }),
  field("price", "number", { options: { currency: true, step: "0.01" }, validation: { min: "0", max: "99999.99" } }),
  field("active", "boolean", { required: true, showInList: true, filterable: true, sortable: true }),
  field("published_on", "date", { showInList: true, filterable: true, sortable: true }),
  field("starts_at", "datetime", { options: { studioTimestampDefault: "now" }, showInList: true }),
  field("kind", "select", { options: { values: ["news", "guide", "release"] }, showInList: true, filterable: true }),
  field("cover", "image", { options: { bucket: "covers" } }),
  field("attachment", "file", { options: { bucket: "files" } }),
  field("author", "relation", { options: { target: "authors", cardinality: "belongsTo", foreignKey: "author_id" } }),
  field("membership", "relation", {
    options: {
      target: "memberships",
      cardinality: "belongsTo",
      keyColumns: [
        { column: "org", references: "org", shared: true },
        { column: "membership_seat", references: "seat", shared: false },
      ],
    },
  }),
  field("badges", "multirelation", {
    options: { target: "badges", cardinality: "manyToMany", junctionTable: "badge_post", localKeys: ["post_id"], foreignKeys: ["badge_org", "badge_seat"] },
  }),
  field("tags", "multirelation", { options: { target: "tags", cardinality: "manyToMany", junctionTable: "posts_tags", localKey: "post_id", foreignKey: "tag_id" } }),
  field("comments", "multirelation", { readOnly: true, options: { target: "comments", cardinality: "hasMany", foreignKey: "post_id" } }),
  field("settings", "json", { validation: { maxItems: 10, minItems: 1 } }),
  field("embed", "xml"),
  field("snippet", "code"),
  field("fee", "currency"),
  field("read_time", "duration"),
  field("location", "geopoint"),
  field("action", "button"),
  field("embedding", "text", { readOnly: true, options: { dimensions: 1536 } }),
  field("sections", "blocks", {
    localized: true,
    defaultLocale: "en",
    options: {
      blockTypes: [
        {
          name: "hero",
          label: "Hero",
          icon: null,
          fields: [
            { name: "headline", label: "Headline", widget: "text", required: true, localized: false },
            { name: "mood", label: "Mood", widget: "select", required: false, localized: false, options: { values: ["calm", "loud"] } },
            { name: "image", label: "Image", widget: "image", required: false, localized: false, options: { bucket: "covers" } },
          ],
        },
      ],
    },
  }),
  field("status", "publish", { required: true, showInList: true, filterable: true }),
  field("created_at", "datetime", { readOnly: true, showInList: true, sortable: true, options: { studioTimestampDefault: "now" } }),
]

/** The widgets {@link EVERY_WIDGET_FIELDS} covers, which a test checks the document keeps. */
export const COVERED_WIDGETS = [
  "uuid", "text", "email", "url", "slug", "derivedText", "color", "richtext", "number", "boolean", "date",
  "datetime", "select", "image", "file", "relation", "multirelation", "json", "xml", "code", "currency",
  "duration", "geopoint", "button", "blocks", "publish",
] as const

export const POST: Record<string, unknown> = {
  name: "Post",
  tableName: "posts",
  label: "Post",
  labelPlural: "Posts",
  constraints: [{ name: "posts_views_check", columns: ["views"], rule: { op: "gte" } }],
  indexes: [{ name: "posts_slug_idx", fields: ["slug"], unique: true, using: "btree" }],
  singleton: false,
  publishing: true,
  versions: { drafts: true, keep: 20, versionsTable: "posts_versions", localizedColumns: ["body"] },
  softDelete: true,
  timestamps: true,
  hasHooks: true,
  listColumns: ["title", "email", "views"],
  searchFields: ["title", "email"],
  defaultSort: { field: "created_at", direction: "desc" },
  primaryKey: ["id"],
  fields: EVERY_WIDGET_FIELDS,
  studioKeeps: ["created_at"],
}

const SETTINGS: Record<string, unknown> = {
  name: "SiteSettings",
  tableName: "site_settings",
  // The engine sends null where a project set no label, and leaves the words to the app.
  label: null,
  labelPlural: null,
  constraints: [],
  indexes: [],
  singleton: true,
  publishing: false,
  versions: null,
  softDelete: false,
  timestamps: false,
  hasHooks: false,
  listColumns: ["name"],
  searchFields: [],
  defaultSort: { field: "name", direction: "asc" },
  primaryKey: ["name"],
  fields: [field("name", "text", { required: true, showInList: true })],
  primaryKeyTyped: true,
}

const MEMBERSHIP: Record<string, unknown> = {
  name: "Membership",
  tableName: "memberships",
  label: "Membership",
  labelPlural: "Memberships",
  constraints: [],
  indexes: [],
  singleton: false,
  publishing: false,
  versions: null,
  softDelete: false,
  timestamps: false,
  hasHooks: false,
  listColumns: ["org_id", "user_id"],
  searchFields: [],
  defaultSort: { field: "org_id", direction: "desc" },
  primaryKey: ["org_id", "user_id"],
  fields: [field("org_id", "uuid", { required: true }), field("user_id", "uuid", { required: true })],
}

/** Values that must never reach a generated file. A test looks for each of these strings. */
export const PRIVATE_VALUES = [
  "secret-admin-role",
  "Secret Nav Group",
  "secret-project-name",
  "secret-bucket",
  "secret-draft-visibility",
  "SecretGlobal",
  "posts_slug_idx",
  "posts_versions",
  "posts_views_check",
] as const

export const ENGINE_MODELS: unknown[] = [POST, SETTINGS, MEMBERSHIP]

export const ENGINE_ADMIN_DOCUMENT: Record<string, unknown> = {
  version: 1,
  localization: { locales: ["en", "fr"], defaultLocale: "en" },
  navigation: [{ group: "Secret Nav Group", items: [{ label: "Post", model: "posts" }] }],
  models: ENGINE_MODELS,
  globals: [{ name: "SecretGlobal", tableName: "secret_global", fields: [field("token", "text")] }],
  storageBuckets: [{ name: "secret-bucket", public: false }],
  publishing: { draftVisibility: "secret-draft-visibility", previewDefaultTtl: 3600 },
  adminRoles: ["secret-admin-role"],
  projectName: "secret-project-name",
}

/** The same document with a key nothing knows added at every level, on every object. */
export function withExtraKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withExtraKeys)
  if (value === null || typeof value !== "object") return value
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) out[key] = withExtraKeys(inner)
  out["leakedByAccident"] = "leaked-extra-value"
  return out
}
