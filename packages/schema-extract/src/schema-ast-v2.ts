/**
 * AST v2 wire format, canonical types and emitters.
 * Parsers build {@link ParsedField}; only `emitField` / `emitModel` / `emitSchema` produce JSON.
 */

import type { AuthUserOnDelete, FieldValidation } from "@supatype/types"
import type { ChildOperation, ManifestMcpTool } from "@supatype/shared"
import type { RenameJournalEntry } from "./rename-journal.js"
import { declaredEmailNames } from "./model-emails.js"

// Re-exported so consumers of these AST types need no second import for the one field that is
// declared elsewhere: the bound contract lives beside the modifiers that compile into it.
export type { FieldValidation }

export const AST_VERSION = 2 as const

/**
 * Every field kind the extractor can produce. **The registry, not a list.**
 *
 * A kind used to exist the moment someone wrote `scalar("newThing")` in the extractor's type switch,
 * with nothing anywhere enumerating the set. That is how nine kinds came to accept a declared bound
 * and silently enforce nothing: no code and no test could ask "what are all the kinds", so each was
 * handled wherever someone happened to look.
 *
 * Naming a kind here is now the only way to create one, because {@link scalar} takes a `FieldKind`.
 * Anything keyed by `Record<FieldKind, T>` is then exhaustive by the compiler rather than by
 * somebody remembering: `BOUNDS_BY_KIND` in `field-bounds.ts` is the first such consumer, so adding
 * a kind here fails the build until it is classified there.
 */
export const FIELD_KINDS = [
  // Text-shaped
  "text",
  "email",
  "url",
  "slug",
  "color",
  "xml",
  "ip",
  "cidr",
  "macaddr",
  "tsQuery",
  "tsVector",
  "richText",
  "bytes",
  // Numeric
  "integer",
  "smallInt",
  "bigInt",
  "float",
  "serial",
  "bigSerial",
  "decimal",
  "money",
  // Temporal
  "datetime",
  "timestamp",
  "date",
  "interval",
  // Collections and structured values
  "array",
  "blocks",
  "json",
  "button",
  "enum",
  // Fixed-shape scalars
  "boolean",
  "uuid",
  // Storage, spatial, plugin
  "image",
  "file",
  "geo",
  "vector",
  "relation",
  "custom",
  // Composites, expanded into real columns before they reach a table
  "timestamps",
  "publishable",
  "softDelete",
] as const

export type FieldKind = (typeof FIELD_KINDS)[number]

/** True for a kind this CLI knows, such as one read back off the wire. */
export function isFieldKind(kind: string): kind is FieldKind {
  return FIELD_KINDS.some((known) => known === kind)
}

export type DefaultAst =
  | { kind: "value"; value: string | number | boolean | null }
  | { kind: "now" }
  | { kind: "genRandomUuid" }
  | { kind: "expression"; expr: string }

export interface DbFieldAnnotations {
  pgType?: string
  unique?: boolean
  index?: boolean
  foreignKey?: string
  /**
   * Every link column of a relation to a model with a composite primary key, in the order the
   * target declares its key. Absent for a one-field target, which `foreignKey` names.
   */
  foreignKeys?: string[]
  serverGenerated?: boolean
  elementType?: string
  /**
   * A `SupatypeAuthUserId` field: it holds an `auth.users` id. The engine cannot tell one from any
   * other UUID, and needs to: a model keyed by one is a user's own (O1).
   */
  authUserId?: true
  /**
   * `SupatypeAuthUserId<{ onDelete }>`: the field opts in to a foreign key to `auth.users`, and this
   * is what deleting the user does to the row. Absent, the engine adds no key.
   */
  authUserOnDelete?: AuthUserOnDelete
  /**
   * `Immutable<F>`, `CreatedBy`, or a relation with `inheritFrom`: the column never changes after
   * the row is created. The engine refuses an update that changes it, for every caller.
   */
  immutable?: true
  /**
   * `CreatedBy` or `UpdatedBy`: the engine stamps `auth.uid()` on insert, and for `updatedBy` on
   * every update, overwriting what was sent. With no signed-in user the sent value is kept.
   */
  stamp?: FieldStamp
  /**
   * A `RelatedTo` with `inheritFrom`: the name of another belongsTo field of the same model. On
   * insert the link columns are copied from the row that field points at.
   */
  inheritFrom?: string
}

/** Which of `CreatedBy` and `UpdatedBy` a field is, as the AST spells it. */
export type FieldStamp = "createdBy" | "updatedBy"

export interface PlatformFieldAnnotations {
  editor?: string
  readOnly?: boolean
  /** Studio searches this column in the list view. Set by `Searchable<T>`. */
  searchable?: boolean
}

export interface FieldAnnotations {
  db?: DbFieldAnnotations
  platform?: PlatformFieldAnnotations
}

/** Kernel facts only: never db/platform keys at this layer. */
export interface KernelFieldFacts {
  required?: boolean
  primaryKey?: boolean
  /** A block's field declared `NotLocalized<>`: the pass that localises a block's copy leaves it alone. Block fields only. */
  notLocalized?: boolean
  /** A typed key declared to never change (`NaturalKey<T>`). Always with `primaryKey`. */
  naturalKey?: boolean
  default?: DefaultAst
  localized?: boolean
  cardinality?: string
  target?: string
  values?: string[]
  from?: string
  sources?: string[]
  template?: string
  bucket?: string
  accessMode?: string
  geoType?: string
  srid?: number
  dimensions?: number
  blocks?: BlockDefinitionAst[]
  check?: string
  validation?: FieldValidation
  /**
   * `JSON<T[]>` rather than `JSON<{...}>`, read from the declared type argument.
   *
   * Persisted because a model constraint naming this column with `ItemCount<>` has to resolve the
   * same measure the field's own `MaxItems` would, and by then the type node is long gone. The
   * engine never reads it: it receives the measure already resolved.
   */
  jsonArray?: boolean
  precision?: number
  scale?: number
  references?: string
  through?: string
  onDelete?: string
  onUpdate?: string
  uniqueFk?: boolean
  plugin?: string
  fieldType?: string
  tsType?: string
  index?: boolean
  /** `GENERATED {ALWAYS | BY DEFAULT} AS IDENTITY` on an integer column (identity-contract). */
  identity?: IdentityAst
  /**
   * `AutoIncrement<>`: an identity `byDefault` column that a live `SERIAL` column also satisfies,
   * so one made when `AutoIncrement` compiled to a serial is left as it is (identity-contract).
   */
  autoIncrement?: true
  /** `GENERATED ALWAYS AS (expression) STORED` (identity-contract). */
  generated?: GeneratedAst
}

/** An identity column's mode as the AST spells it (`Identity<T, "by-default">` is `byDefault`). */
export type IdentityAst = "always" | "byDefault"

/** A stored generated column: the expression, verbatim SQL over the row's columns. */
export interface GeneratedAst {
  expression: string
  stored: true
}

/**
 * The `cache` declaration as it reaches the AST. See `ModelMeta.cache` in `@supatype/types` for
 * what each setting means; this is the wire shape, kept narrow so a typo in the extractor is a
 * type error rather than an extra key nobody reads.
 */
export interface ModelCacheAst {
  enabled?: boolean
  maxTtl?: number
  public?: boolean
  rows?: boolean
}

/**
 * The `erasure` declaration as it reaches the AST: column names only. See `ModelMeta.erasure` in
 * `@supatype/types`. Travels to the server on the route manifest (`erasure`), like `cache`.
 */
export interface ModelErasureAst {
  tenant?: string
  subject?: string
  subjectFallback?: string
  personal: string[]
}

/**
 * The `site` declaration as it reaches the AST. See `ModelMeta.site` in `@supatype/types`.
 * `visibleAt` is the column name. Travels to the server on the route manifest (`site_rebuild`), like
 * `cache`. Only `rebuild: true` gets this far: push refuses a list of site names.
 */
export interface ModelSiteAst {
  rebuild: true | string[]
  visibleAt?: string
}

/** One schema-declared outbound webhook as it reaches the AST. See `ModelMeta.webhooks`. */
export interface ModelWebhookAst {
  on: Array<"create" | "update" | "delete">
  url: string
  secret: string
}

/** The `webhooks` declaration on a model, keyed by project-unique webhook name. */
export type ModelWebhooksAst = Record<string, ModelWebhookAst>

/** One declared email as it reaches the AST. See `ModelMeta.emails`. */
export interface ModelEmailAst {
  on: Array<"create" | "update">
  /** An Email field name, or `env(NAME)`. */
  to: string
  when?: Record<string, string | number | boolean>
  details?: string[]
  privateDetails?: string[]
  perAddressPerDay?: number
}

/** The `emails` declaration on a model, keyed by project-unique email name. */
export type ModelEmailsAst = Record<string, ModelEmailAst>

/**
 * The `mcp` declaration as it reaches the AST: what the app MCP exposes of the model. See
 * `ModelMeta.mcp` in `@supatype/types`. Like `cache`, it travels to the server on the route
 * manifest (`mcp_app`), not through the engine, which drops platform keys it does not know.
 */
export interface ModelMcpAst {
  description: string
  expose: Array<"read" | "create" | "update" | "delete" | "publish">
  toolPrefix?: string
  fields?: { only?: string[]; describe?: Record<string, string> }
  confirmDelete?: false
  /** The unique field `<prefix>_bulk` upserts by. */
  upsertKey?: string
  /**
   * True when this model's tools carry the relations in the model's `children` (platform
   * annotation). The deprecated object form of `mcp.children` is turned into `children` plus this
   * before the AST is built, so nothing downstream sees it.
   */
  children?: true
}

/** One entry of the model's `children`, as declared. */
export interface ModelMcpChildAst {
  ops: ChildOperation[]
  max?: number
  via?: string
}

/** Internal parse result: not serialized. */
export interface ParsedField {
  kind: FieldKind
  kernel: KernelFieldFacts
  db: DbFieldAnnotations
  platform: PlatformFieldAnnotations
}

export type FieldAstV2 = {
  kind: string
  annotations?: FieldAnnotations
  /** The union a `blocks` field, a nested one, or a rich text field with blocks allows. */
  blocks?: BlockDefinitionAst[]
} & Record<string, unknown>

/** Which of a block's own fields its card in Studio shows: a text field or two, and an image field. */
export interface BlockPreviewAst {
  title?: string
  subtitle?: string
  media?: string
}

export interface BlockDefinitionAst {
  name: string
  label?: string
  icon?: string
  preview?: BlockPreviewAst
  fields: Record<string, FieldAstV2>
}

export interface ModelAstV2 {
  name: string
  fields: Record<string, FieldAstV2>
  options: Record<string, unknown>
  annotations: {
    db: { tableName: string; indexes: unknown[]; constraints?: unknown[] }
    platform: {
      access: Record<string, unknown>
      hooks?: Record<string, unknown>
      validate?: Record<string, unknown>
      /** Columns Studio's list view searches. See {@link emitModel}. */
      searchFields?: string[]
      cache?: ModelCacheAst
      mcp?: ModelMcpAst
      /** The `source` declaration, as written. Travels as the manifest's `sources` map. */
      source?: Record<string, unknown>
      erasure?: ModelErasureAst
      /** The `site` declaration. Travels as the manifest's `site_rebuild` map. */
      site?: ModelSiteAst
      /** The `webhooks` declaration. Travels as the manifest's `webhooks` map. */
      webhooks?: ModelWebhooksAst
      /** The `emails` declaration. Travels as the manifest's `emails` map. */
      emails?: ModelEmailsAst
      /** The `HasMany` relations written together with the model, keyed by the relation field. */
      children?: Record<string, ModelMcpChildAst>
    }
  }
}

export interface ExtractedStorageBucketAst {
  id: string
  /** Left out, with `accessMode`, when the schema names no visibility: a push keeps the live one. */
  public?: boolean
  accessMode?: "public" | "private" | "custom"
  allowedMimeTypes?: string[]
  fileSizeLimit?: number
  access?: Record<string, unknown>
  s3BucketPolicy?: string
}

/** What a realtime channel parameter holds: `UUID`, `string` or `Int` in the schema. */
export type ChannelParamKind = "uuid" | "string" | "integer"

export interface ChannelParamAst {
  name: string
  type: ChannelParamKind
}

/**
 * One `Channel<>` declaration, as the engine reads it (section 14.1 of the realtime private channels
 * plan). An operation the schema leaves out is `null`: denied to every caller but the service role.
 */
export interface ExtractedChannelAst {
  name: string
  pattern: string
  params: ChannelParamAst[]
  access: {
    join: Record<string, unknown> | null
    send: Record<string, unknown> | null
    track: Record<string, unknown> | null
  }
}

/** How hard `pg_topics` works to keep an acknowledged event. */
export type TopicDurabilityKind = "relaxed" | "durable" | "replicated"

/** The types a topic's event field and a queue's message field take, as the engine reads them. */
export type MessageTypeAst =
  | { kind: "string" | "number" | "boolean" | "uuid" | "timestamp" }
  | { kind: "literals"; values: string[] }
  | { kind: "object"; fields: MessageFieldAst[] }
  | { kind: "array"; items: MessageTypeAst }

export interface MessageFieldAst {
  name: string
  type: MessageTypeAst
  optional: boolean
}

export type TopicEventTypeAst = MessageTypeAst
export type TopicFieldAst = MessageFieldAst

/**
 * One `Topic<>` declaration, as the engine's `TopicAst` reads it. What the declaration leaves out
 * is left out here, for the engine to default (4 bands, 7 days, durable). An operation with no rule
 * is denied to every caller but the service role.
 */
export interface ExtractedTopicAst {
  /** As declared (`order-events`); its snake case form names the queue table. */
  name: string
  event: TopicFieldAst[]
  key?: string
  bands?: number
  retention?: string
  durability?: TopicDurabilityKind
  access: { publish?: Record<string, unknown>; subscribe?: Record<string, unknown> }
  groups: Record<string, Record<string, unknown>>
}

/** A queue's declared consumer: an edge function, and how the dispatcher calls it. */
export interface QueueHandlerAst {
  function: string
  batch?: number
  timeout?: number
}

/**
 * One `Queue<>` declaration, as the engine reads it. What the declaration leaves out is left out
 * here, for the engine to default. An operation with no rule is denied to every caller but the
 * service role.
 */
export interface ExtractedQueueAst {
  /** As declared (`send-welcome`); its snake case form is the name callers pass to `queues.*`. */
  name: string
  message: MessageFieldAst[]
  visibility?: string
  attempts?: number
  backoff?: string
  retention?: string
  partitions?: number
  access: { send?: Record<string, unknown>; receive?: Record<string, unknown> }
  handler?: QueueHandlerAst
}

/**
 * What a topic no `Channel<>` matches may carry: `open` leaves broadcast and presence as they were,
 * `declared` refuses them. From `realtime.channels` in `supatype.config.ts`.
 */
export type RealtimeChannelMode = "open" | "declared"

/** One SQL tool as the engine reads it: its function's name, arguments in order, and the SELECT. */
export interface EngineMcpToolAst {
  name: string
  args: Array<{ name: string; type: string }>
  sql: string
}

/** An installed package the schema takes models from (feature-packages.ts). */
export interface FeaturePackageAst {
  name: string
  /** The installed version, so an update counts as a change to the schema. */
  version: string
}

export interface ExtractedSchemaAstV2 {
  astVersion: typeof AST_VERSION
  models: ModelAstV2[]
  /** Every declared email name, sorted. Left out when there are none. The engine reads this. */
  emails?: string[]
  /**
   * The project's rename journal (`supatype/renames.json`), which the engine reads as declared
   * renames. Attached by `loadSchemaAst`, absent when the journal is empty.
   */
  renameJournal?: RenameJournalEntry[]
  storageBuckets?: ExtractedStorageBucketAst[]
  /** Declared realtime channels, in declaration order. Absent when the schema declares none. */
  channels?: ExtractedChannelAst[]
  /** Declared topics, in declaration order. Absent when the schema declares none. */
  topics?: ExtractedTopicAst[]
  /** Declared queues, in declaration order. Absent when the schema declares none. */
  queues?: ExtractedQueueAst[]
  /**
   * Every custom app MCP tool (`McpTool<>`), as the route manifest carries it. Read by the manifest,
   * the handler types and the reports; the engine ignores the key.
   */
  mcpTools?: ManifestMcpTool[]
  /**
   * The feature packages the schema imports, absent when it imports none. Read by the generated client
   * and by what writes their hooks and functions; the engine ignores the key.
   */
  featurePackages?: FeaturePackageAst[]
  /**
   * The SQL tools, as the engine reads them: it creates `supatype_mcp.<name>` from each. Absent when
   * the schema declares none, which an engine without the `mcp_sql_tools` capability never sees.
   */
  mcp_tools?: EngineMcpToolAst[]
  /**
   * Realtime settings from `supatype.config.ts`, attached by `withRealtime`. Absent when the config
   * states none, which the engine reads as `open`.
   */
  realtime?: { channels: RealtimeChannelMode }
  locales?: string[]
  defaultLocale?: string
  /** Things the extractor noticed that are not errors, which the engine reports with a push's own. */
  warnings?: string[]
  /**
   * Draft visibility and preview-link bounds, from `supatype.config.ts`.
   *
   * Not extracted from the schema like everything else here: it is a project setting that the
   * engine needs at the moment it compiles the draft policies, so it rides the same payload rather
   * than growing a delivery path of its own. Attached by `withPublishing`, and absent for a project
   * with no versioned model.
   */
  publishing?: {
    draftVisibility: string[]
    previewDefaultTtl: number
    previewMaxRecordTtl: number
    previewMaxProjectTtl: number
    previewAllowProjectScope: boolean
  }
  /**
   * Studio settings from `supatype.config.ts`: admin roles, the project name, where each model
   * renders. Not schema, and never part of the stored schema snapshot: the engine adds them to the
   * admin config a push stores, which is the copy the API server serves to Studio. Attached by
   * `withStudioSettings`.
   */
  studio?: Record<string, unknown>
}

/**
 * The Postgres type each field kind maps to, as published in the AST.
 *
 * A contract, not a hint: consumers generate parsers and casts from it. `money` and `decimal` said
 * `TEXT` here while the engine creates `NUMERIC(19,4)` and `NUMERIC`, so anyone reading this wrote
 * code that rejected every value the column returns. The engine's own `default_pg_type` agreed
 * with the mistake for `money`, and was already right for `decimal`, which is what made it look
 * considered.
 */
const DEFAULT_DB_BY_KIND: Partial<Record<FieldKind, Partial<DbFieldAnnotations>>> = {
  text: { pgType: "TEXT" },
  richText: { pgType: "JSONB" },
  integer: { pgType: "INTEGER" },
  smallInt: { pgType: "SMALLINT" },
  bigInt: { pgType: "BIGINT" },
  float: { pgType: "DOUBLE PRECISION" },
  boolean: { pgType: "BOOLEAN" },
  datetime: { pgType: "TIMESTAMPTZ" },
  date: { pgType: "DATE" },
  timestamp: { pgType: "TIMESTAMP WITH TIME ZONE" },
  uuid: { pgType: "UUID" },
  email: { pgType: "TEXT" },
  url: { pgType: "TEXT" },
  slug: { pgType: "TEXT" },
  enum: { pgType: "TEXT" },
  json: { pgType: "JSONB" },
  decimal: { pgType: "NUMERIC" },
  bytes: { pgType: "BYTEA" },
  serial: { pgType: "SERIAL" },
  bigSerial: { pgType: "BIGSERIAL" },
  money: { pgType: "NUMERIC(19,4)" },
  ip: { pgType: "INET" },
  cidr: { pgType: "CIDR" },
  macaddr: { pgType: "MACADDR" },
  xml: { pgType: "XML" },
  tsQuery: { pgType: "TSQUERY" },
  tsVector: { pgType: "TSVECTOR" },
  color: { pgType: "TEXT" },
  array: { pgType: "ARRAY" },
  image: { pgType: "JSONB" },
  file: { pgType: "JSONB" },
  geo: { pgType: "GEOGRAPHY" },
  vector: { pgType: "VECTOR" },
  blocks: { pgType: "JSONB" },
}

const DEFAULT_PLATFORM_BY_KIND: Partial<Record<FieldKind, Partial<PlatformFieldAnnotations>>> = {
  richText: { editor: "rich" },
}

const COMPOSITE_KINDS = new Set(["timestamps", "publishable", "softDelete"])

function hasKeys(obj: object): boolean {
  return Object.keys(obj).length > 0
}

function stripUndefined<T extends object>(obj: T): Partial<T> {
  const out: Partial<T> = { ...obj }
  for (const [k, v] of Object.entries(out)) {
    if (v === undefined) Reflect.deleteProperty(out, k)
  }
  return out
}

/**
 * Start a parsed field with kind defaults for db/platform namespaces.
 *
 * Takes a plain `string` rather than a `FieldKind` because it is also called with a kind read back
 * off the wire, where the value came from JSON and carries no compile-time guarantee. The optional
 * lookup plus the fallback is what makes an unrecognised one safe.
 */
export function defaultPgTypeForKind(kind: string): string {
  const byKind: Partial<Record<string, Partial<DbFieldAnnotations>>> = DEFAULT_DB_BY_KIND
  return byKind[kind]?.pgType ?? "TEXT"
}

/** Flat wire shape for fields nested inside `blocks` definitions (engine FieldAst serde). */
export function emitBlockNestedField(field: FieldAstV2): FieldAstV2 {
  const annotations = (field.annotations ?? {}) as FieldAnnotations
  const db = annotations.db ?? {}
  const platform = annotations.platform ?? {}

  const wire: FieldAstV2 = {
    kind: field.kind,
    pgType: db.pgType ?? defaultPgTypeForKind(String(field.kind)),
    required: field.required ?? false,
    unique: db.unique ?? false,
    localized: field.localized ?? false,
  }

  if (platform.readOnly) wire.readOnly = true
  if (field.primaryKey) wire.primaryKey = true
  if (field.notLocalized === true) wire.notLocalized = true
  if (field.default !== undefined) wire.default = field.default
  if (field.from !== undefined) wire.from = field.from
  if (field.values !== undefined) wire.values = field.values
  if (field.bucket !== undefined) wire.bucket = field.bucket
  if (field.accessMode !== undefined) wire.accessMode = field.accessMode
  if (field.geoType !== undefined) wire.geoType = field.geoType
  if (field.srid !== undefined) wire.srid = field.srid
  if (field.dimensions !== undefined) wire.dimensions = field.dimensions
  // The engine requires it on an array, and types the array by it: without it a block holding
  // `Int[]` failed to parse, and the CLI typed it `string[]`.
  if (db.elementType !== undefined) wire.elementType = db.elementType
  if (field.check !== undefined) wire.check = field.check
  if (field.validation !== undefined) wire.validation = field.validation
  if (field.precision !== undefined) wire.precision = field.precision
  if (field.scale !== undefined) wire.scale = field.scale
  if (field.sources !== undefined) wire.sources = field.sources
  if (field.template !== undefined) wire.template = field.template
  if (field.plugin !== undefined) wire.plugin = field.plugin
  if (field.fieldType !== undefined) wire.fieldType = field.fieldType
  if (field.tsType !== undefined) wire.tsType = field.tsType
  // A nested `Blocks<>` and a rich text with blocks keep their union. The inner blocks arrive in
  // wire form already (emitField wrote them), so they pass through as they are.
  if (field.blocks !== undefined) wire.blocks = field.blocks

  return wire
}

export function scalar(
  kind: FieldKind,
  extra?: {
    kernel?: Partial<KernelFieldFacts>
    db?: Partial<DbFieldAnnotations>
    platform?: Partial<PlatformFieldAnnotations>
  },
): ParsedField {
  return {
    kind,
    kernel: { ...(extra?.kernel ?? {}) },
    db: { ...DEFAULT_DB_BY_KIND[kind], ...stripUndefined(extra?.db ?? {}) },
    platform: { ...DEFAULT_PLATFORM_BY_KIND[kind], ...stripUndefined(extra?.platform ?? {}) },
  }
}

export function emitField(parsed: ParsedField): FieldAstV2 {
  if (COMPOSITE_KINDS.has(parsed.kind)) {
    return { kind: parsed.kind }
  }

  const db = stripUndefined({
    ...DEFAULT_DB_BY_KIND[parsed.kind],
    ...parsed.db,
  }) as DbFieldAnnotations

  const platform = stripUndefined({
    ...DEFAULT_PLATFORM_BY_KIND[parsed.kind],
    ...parsed.platform,
  }) as PlatformFieldAnnotations

  const wire: FieldAstV2 = { kind: parsed.kind }

  const kernel = parsed.kernel
  if (kernel.required !== undefined) wire.required = kernel.required
  if (kernel.primaryKey) wire.primaryKey = true
  if (kernel.naturalKey) wire.naturalKey = true
  if (kernel.notLocalized) wire.notLocalized = true
  if (kernel.default !== undefined) wire.default = kernel.default
  if (kernel.localized) wire.localized = true
  if (kernel.cardinality !== undefined) wire.cardinality = kernel.cardinality
  if (kernel.target !== undefined) wire.target = kernel.target
  if (kernel.values !== undefined) wire.values = kernel.values
  if (kernel.from !== undefined) wire.from = kernel.from
  if (kernel.sources !== undefined && kernel.sources.length > 0) wire.sources = kernel.sources
  if (kernel.template !== undefined) wire.template = kernel.template
  if (kernel.bucket !== undefined) wire.bucket = kernel.bucket
  if (kernel.accessMode !== undefined) wire.accessMode = kernel.accessMode
  if (kernel.geoType !== undefined) wire.geoType = kernel.geoType
  if (kernel.srid !== undefined) wire.srid = kernel.srid
  if (kernel.dimensions !== undefined) wire.dimensions = kernel.dimensions
  if (kernel.blocks !== undefined) {
    wire.blocks = kernel.blocks.map((blockDef) => ({
      ...blockDef,
      fields: Object.fromEntries(
        Object.entries(blockDef.fields).map(([name, nested]) => [
          name,
          emitBlockNestedField(nested),
        ]),
      ),
    }))
  }
  if (kernel.check !== undefined) wire.check = kernel.check
  if (kernel.validation !== undefined) wire.validation = kernel.validation
  if (kernel.jsonArray === true) wire.jsonArray = true
  if (kernel.precision !== undefined) wire.precision = kernel.precision
  if (kernel.scale !== undefined) wire.scale = kernel.scale
  if (kernel.references !== undefined) wire.references = kernel.references
  if (kernel.through !== undefined) wire.through = kernel.through
  if (kernel.onDelete !== undefined) wire.onDelete = kernel.onDelete
  if (kernel.onUpdate !== undefined) wire.onUpdate = kernel.onUpdate
  if (kernel.uniqueFk) wire.uniqueFk = true
  if (kernel.plugin !== undefined) wire.plugin = kernel.plugin
  if (kernel.fieldType !== undefined) wire.fieldType = kernel.fieldType
  if (kernel.tsType !== undefined) wire.tsType = kernel.tsType
  if (parsed.kind === "blocks" && kernel.index !== undefined) wire.index = kernel.index
  if (kernel.identity !== undefined) wire.identity = kernel.identity
  if (kernel.autoIncrement === true) wire.autoIncrement = true
  if (kernel.generated !== undefined) wire.generated = kernel.generated

  const annotations: FieldAnnotations = {}
  if (hasKeys(db)) annotations.db = db
  if (hasKeys(platform)) annotations.platform = platform
  if (hasKeys(annotations)) wire.annotations = annotations

  return wire
}

export function emitModel(
  name: string,
  fields: Record<string, FieldAstV2>,
  options: Record<string, unknown>,
  tableName: string,
  access: Record<string, unknown>,
  indexes: unknown[] = [],
  hooks: Record<string, unknown> = {},
  constraints: unknown[] = [],
  validators: Record<string, unknown> = {},
  searchFields: string[] = [],
  cache?: ModelCacheAst | undefined,
  mcp?: ModelMcpAst | undefined,
  source?: Record<string, unknown> | undefined,
  erasure?: ModelErasureAst | undefined,
  children?: Record<string, ModelMcpChildAst> | undefined,
  site?: ModelSiteAst | undefined,
  webhooks?: ModelWebhooksAst | undefined,
  emails?: ModelEmailsAst | undefined,
): ModelAstV2 {
  return {
    name,
    fields,
    options,
    annotations: {
      // Constraints sit in `db` beside `indexes`: both are things Postgres holds, unlike `access`
      // and `hooks`, which the API layer enforces.
      db: { tableName, indexes, ...(constraints.length > 0 && { constraints }) },
      // Hooks sit in `platform` beside `access`: they are an API-layer concern, not a column one,
      // supatype-server reads them, Postgres never sees them.
      // Validators sit in `platform` beside `hooks`: both are enforced by the API layer on the
      // write path, and neither is something Postgres knows about.
      // `searchFields` sits in `platform` because it is an admin-UI concern: Studio's list view
      // renders its search box when a model has them and filters on the first. Postgres knows
      // nothing about it, which is why it is not in `db` beside `indexes`: searching a column and
      // indexing one are different asks, and `Indexed` already covers the latter.
      platform: {
        access,
        ...(Object.keys(hooks).length > 0 && { hooks }),
        ...(Object.keys(validators).length > 0 && { validate: validators }),
        ...(searchFields.length > 0 && { searchFields }),
        // Cache sits in `platform` beside `hooks` for the same reason, and travels the same way:
        // the route manifest, not this AST. The schema engine re-serialises its own parsed struct
        // when it writes `ast_snapshot`, and its `PlatformModelAnnotations` knows only `access`
        // and `searchFields`, so this key, like `hooks` above it, does not survive that round
        // trip and the manifest is what the server actually reads. Kept here because the AST is
        // the schema's own description of itself, and a reader looking for the declaration should
        // find it next to the other API-layer concerns.
        ...(cache !== undefined && { cache }),
        // The app MCP's exposure sits beside it and travels the same way: the manifest's `mcp_app`.
        ...(mcp !== undefined && { mcp }),
        // A synced model's source travels the same way: the manifest's `sources`.
        ...(source !== undefined && { source }),
        // Erasure columns travel the same way: the manifest's `erasure`.
        ...(erasure !== undefined && { erasure }),
        // The site rebuild declaration travels the same way: the manifest's `site_rebuild`.
        ...(site !== undefined && { site }),
        // Outbound webhook declarations travel the same way: the manifest's `webhooks`.
        ...(webhooks !== undefined && { webhooks }),
        // Email declarations travel the same way: the manifest's `emails`.
        ...(emails !== undefined && { emails }),
        // Children sit beside `mcp` and travel the same way: the manifest's `models` map, and the
        // `mcp_app` map for a model whose `mcp.children` is true. The engine drops the key.
        ...(children !== undefined && Object.keys(children).length > 0 && { children }),
      },
    },
  }
}

export function emitSchema(
  models: ModelAstV2[],
  extras?: {
    storageBuckets?: ExtractedSchemaAstV2["storageBuckets"]
    channels?: ExtractedChannelAst[]
    topics?: ExtractedTopicAst[]
    queues?: ExtractedQueueAst[]
    mcpTools?: ManifestMcpTool[]
    mcpSqlTools?: EngineMcpToolAst[]
    warnings?: string[]
    locales?: string[]
    defaultLocale?: string
  },
): ExtractedSchemaAstV2 {
  // The names alone, for the engine: it makes the `email` schema while there is one.
  const emails = declaredEmailNames(models)
  return {
    astVersion: AST_VERSION,
    models,
    ...(emails.length > 0 && { emails }),
    ...(extras?.storageBuckets !== undefined &&
      extras.storageBuckets.length > 0 && { storageBuckets: extras.storageBuckets }),
    ...(extras?.channels !== undefined && extras.channels.length > 0 && { channels: extras.channels }),
    ...(extras?.topics !== undefined && extras.topics.length > 0 && { topics: extras.topics }),
    ...(extras?.queues !== undefined && extras.queues.length > 0 && { queues: extras.queues }),
    ...(extras?.mcpTools !== undefined && extras.mcpTools.length > 0 && { mcpTools: extras.mcpTools }),
    ...(extras?.mcpSqlTools !== undefined && extras.mcpSqlTools.length > 0 && { mcp_tools: extras.mcpSqlTools }),
    ...(extras?.warnings !== undefined && extras.warnings.length > 0 && { warnings: extras.warnings }),
    ...(extras?.locales !== undefined && extras.locales.length > 0 && { locales: extras.locales }),
    ...(extras?.defaultLocale !== undefined && { defaultLocale: extras.defaultLocale }),
  }
}
