/**
 * Integrations: the types a project writes (`defineIntegration`, a model's `source` and `erasure`)
 * and the JSON the CLI compiles them to. The compiled half is read by the server and by Cloud, which
 * cannot import `@supatype/shared`, so it lives here.
 *
 * Nothing here names an outside platform. A definition describes how a platform signs its requests,
 * how its keys are obtained and how its objects map to rows.
 */
import type { EnvReference } from "./auth-settings.js"

// ---------------------------------------------------------------------------
// Authoring types
// ---------------------------------------------------------------------------

/** A whole number and a unit: "30s", "5m", "24h", "7d". */
export type IntegrationDuration = `${number}${"s" | "m" | "h" | "d"}`

/** `env("NAME")`, or two of them during a rotation: current, then previous. */
export type SecretInput = EnvReference | readonly [EnvReference, EnvReference]

/** A literal, or `env("NAME")` for a value that must not be committed. */
export type ValueInput = string | EnvReference

/** Where a value sits in a request: a header or a path in the body. */
export type Locator = { header: string } | { body: string }

/** Dotted path, numeric segments index arrays, optional filter suffix "|host", "|lower" or "|tail" (the part after the last "/"). */
export type Path = string

export interface SignInDecl {
  verify: { alg: "HS256"; secret: SecretInput } | { alg: "RS256" | "ES256"; jwksUrl: string }
  /** A glob; "*" matches one DNS label. */
  issuer: string
  audience: ValueInput
  /** In the token claims, e.g. "dest|host". */
  tenant?: Path
  /** Joined with "/". */
  subject: Path | readonly Path[]
  claims?: Record<`app_metadata.${string}`, Path>
  /** Literal values written to app metadata on every sign-in. */
  fixedClaims?: Record<`app_metadata.${string}`, string>
  /** Default "30s". */
  leeway?: IntegrationDuration
  /** Default "24h": a session made by the exchange ends after this. */
  sessionLifetime?: IntegrationDuration
}

export type SignatureDecl =
  | { style: "hmac-base64"; header: string; secret: SecretInput }
  | { style: "hmac-hex"; header: string; prefix?: string; secret: SecretInput }
  | { style: "timestamp-hmac-hex"; header: string; secret: SecretInput; tolerance?: IntegrationDuration }

export interface EventsDecl {
  signature: SignatureDecl
  id: Locator
  topic: Locator
  /** `unsigned`: the signature does not cover it; accepted only under the server's unsigned-tenant rules. */
  tenant?: Locator & { unsigned?: true }
  /** Extra headers stored with the event. */
  keepHeaders?: readonly string[]
  /** Default 5 MiB, ceiling 20 MiB. */
  maxBytes?: number
  /** Topic to hook function name. */
  handlers?: Record<string, string>
}

export type BudgetDecl =
  | { style: "body"; path: Path }
  | { style: "headers"; remaining: string; reset?: string }
  | { style: "back-off" }

/**
 * A lookup made with the stored key after a token exchange sign-in, whose answer fills the user's
 * app metadata when it lacks a named claim. `path` is a template: {tenant}.
 */
export interface SessionDecl {
  request: { method?: "GET" | "POST"; path: string; body?: unknown }
  /** App metadata name to path in the answer. */
  claims: Record<`app_metadata.${string}`, Path>
}

/** What Studio shows a person who is about to paste a key. Everything here is public. */
export interface ConnectionDisplay {
  /** The service's own name. */
  title: string
  /** What connecting it does, in a sentence. */
  summary?: string
  /** What the service calls the key. */
  keyName: string
  /** The https page where the key is made. */
  keyUrl: string
  /** How to make the key there, in order. */
  steps?: readonly string[]
  /** What the key must be allowed to do. */
  permissions?: readonly { name: string; level: string }[]
  /**
   * The command that passes events on while the service cannot reach the project, as on a laptop.
   * `{eventsUrl}` becomes the project's own address. It prints the event secret to paste.
   */
  listen?: string
}

/** What a setup hook may answer as `details`: what Studio shows once the key is connected. */
export interface ConnectionDetails {
  /** A word beside the title, such as "test". */
  badge?: string
  facts?: readonly { label: string; value: string }[]
  /** What the person should know or do. */
  notices?: readonly string[]
  /** What is lost by going over to another account, shown before the key is replaced or disconnected. */
  beforeLeaving?: string
}

export interface ConnectionDecl {
  /** "pasted": a person pastes the project's one key into Studio, and `setup` checks it. */
  obtain: "token-exchange" | "oauth-code" | "static" | "pasted"
  /** `obtain: "pasted"` only, and required there: the hook that checks the key and prepares the service. */
  setup?: string
  /** `obtain: "pasted"` only: a hook called page by page after connecting and then every `every`, one hour or more. */
  catchUp?: { handler: string; every: IntegrationDuration }
  /** `obtain: "pasted"` only, and required there. */
  display?: ConnectionDisplay
  /**
   * `obtain: "pasted"` only: asks for the address of the project's own site beside the key, for a service
   * that sends people back to it. Functions get it with the key, as `siteAddress`.
   */
  siteAddress?: boolean
  /** Template: {tenant}. */
  keyUrl?: string
  /** Templates: {tenant} {subjectToken}. */
  exchange?: { form: Record<string, ValueInput> }
  /** Templates: {tenant} {key} (the current access key) {renewalKey} (the stored renewal key). */
  renew?: { form: Record<string, ValueInput>; before: IntegrationDuration; keepAlive?: IntegrationDuration; finalStatus?: readonly number[] }
  /** One-off key swap through the same lock; template {key}. */
  swap?: { form: Record<string, ValueInput> }
  response?: { key?: Path; expiresIn?: Path; renewal?: Path; renewalExpiresIn?: Path; scopes?: Path }
  /** `obtain: "static"` only. */
  key?: SecretInput
  /** Template: {tenant}. */
  baseUrl: string
  /** Default `{ header: "Authorization", format: "Bearer {key}" }`. */
  apply?: { header: string; format?: string }
  budget?: BudgetDecl
  session?: SessionDecl
}

/** What every erasure rule may add (decision 38). */
export interface ErasureRuleOptions {
  /** Read the tenant from this path in the signed body. An unsigned tenant header must equal it. Without it, an unsigned tenant refuses the topic. */
  tenant?: { body: Path }
  /** Paths the body must have, or the event is refused: stops a body of one topic being relabelled as a wider one. */
  requires?: readonly Path[]
  /** Paths the body must not have, or the event is refused. */
  forbids?: readonly Path[]
}

export type ErasureRuleDecl = ErasureRuleOptions &
  (
    | {
        eraseSubject: Path
        /** Used when the subject path is missing: rows are erased where the model's `erasure.subjectFallback` column equals this path's value. */
        eraseSubjectFallback?: Path
      }
    | { eraseTenant: true; eraseSubjectFallback?: never }
    | { removeConnection: true; eraseSubjectFallback?: never }
  )

export interface IntegrationDefinition {
  /** /^[a-z][a-z0-9_-]{0,39}$/; equals the folder name. */
  name: string
  /** A label only, for messages and docs. */
  tenant?: string
  /** RE2, anchored by the server; required when any URL template uses {tenant}. */
  tenantPattern?: string
  signIn?: SignInDecl
  events?: EventsDecl
  connection?: ConnectionDecl
  /** Topic to operation. */
  erasure?: Record<string, ErasureRuleDecl>
}

// ---------------------------------------------------------------------------
// Shapes shared by the model-level declarations and the compiled JSON
// ---------------------------------------------------------------------------

export interface RequestSpec {
  method: "GET" | "POST"
  path: string
  graphql?: string
  variables?: Record<string, unknown>
}

export type PageSpec =
  | { style: "graphql-cursor"; pageInfo: string; variable: string }
  | { style: "id-cursor"; param: string }
  | { style: "link-header" }
  | { style: "single" }

/**
 * How a shape reads one child table's rows: where they sit in the answer, and the id and field map to use
 * when the child's own are spelled differently there. Paths take the same `|host`, `|lower` and `|tail` suffixes.
 */
export interface ShapeChildSpec {
  path: string
  id?: string
  /** Keys must be columns the child's own `map` already fills. */
  map?: Record<string, string>
}

/** `map` must cover the same columns as the source `map`. */
export interface ShapeSpec {
  id?: string
  version?: string
  map?: Record<string, string>
  /** By the child's `table`, which must be one of the source's `children`. */
  children?: Record<string, ShapeChildSpec>
}

export type VersionSpec = { path: string } | { envelope: string } | { header: string }

export interface SourceChild {
  path: string
  table: string
  parentColumn: string
  id: string
  /** `fromSession`: as on {@link SourceBody}, for the child table's own columns. */
  columns: { id: string; tenant?: string; fromSession?: Record<string, string> }
  map: Record<string, string>
  keep?: string
}

export interface SourceListing {
  request: RequestSpec
  items: string
  page: PageSpec
  shape?: ShapeSpec
}

export type SourceChanges =
  | (SourceListing & { style: "updated-since"; cursor: string })
  | (SourceListing & { style: "event-list"; windowSeconds: number })

/** The parts of a source the same in the model's declaration and in the compiled JSON. */
export interface SourceBody {
  integration: string
  /** Where the object sits in the event body; default the body. */
  root?: string
  /** Path in the object. */
  id: string
  /**
   * `fromSession`: column to session value name. Every row written for a tenant gets these columns from that
   * tenant's connection, beside the tenant stamp. The name is a value the integration's `connection.session.claims`
   * produces, without its `app_metadata.` prefix. A row whose connection lacks the value is written without it.
   * Push refuses a column the model does not have and a name the session lookup does not produce.
   */
  columns: { id: string; tenant?: string; version?: string; fromSession?: Record<string, string> }
  save: string[]
  remove: string[]
  /** Column to path. */
  map: Record<string, string>
  /** A jsonb column holding the whole object. */
  keep?: string
  children?: SourceChild[]
  refetch?: { request: RequestSpec; at: string; shape?: ShapeSpec }
  /** A hook function name; returns rows. */
  transform?: string
  firstCopy?: SourceListing
  changes?: SourceChanges
}

/** A model's `source`, in the meta argument of `Model<Fields, Meta>`. `version` may be a bare path. */
export type SourceDecl = SourceBody & { version?: Path | VersionSpec }

/** A model's `erasure`: all column names. */
export interface ErasureDecl {
  tenant?: string
  subject?: string
  /** The column a fallback erasure matches (the rule's `eraseSubjectFallback` value); a model without one is left alone by it. */
  subjectFallback?: string
  personal?: readonly string[]
}

// ---------------------------------------------------------------------------
// Compiled JSON (manifest keys `integrations`, `sources`, `erasure`)
// ---------------------------------------------------------------------------

/** The variable names a secret is read from: one, or two during a rotation. */
export interface SecretRef {
  env: string[]
}

export type Value = string | SecretRef

export interface SignInSpec {
  verify: { alg: "HS256"; secret: SecretRef } | { alg: "RS256" | "ES256"; jwksUrl: string }
  issuer: string
  audience: Value
  tenant?: string
  subject: string[]
  claims?: Record<string, string>
  fixedClaims?: Record<string, string>
  leewaySeconds: number
  sessionLifetimeSeconds: number
}

export interface EventsSpec {
  signature: { style: string; header: string; prefix?: string; secret: SecretRef; toleranceSeconds?: number }
  id: { header: string } | { body: string }
  topic: { header: string } | { body: string }
  tenant?: ({ header: string } | { body: string }) & { unsigned?: true }
  keepHeaders: string[]
  maxBytes: number
  handlers?: Record<string, string>
}

export interface SessionSpec {
  request: { method: "GET" | "POST"; path: string; body?: unknown }
  claims: Record<string, string>
}

export interface ConnectionSpec {
  obtain: ConnectionDecl["obtain"]
  setup?: string
  catchUp?: { handler: string; everySeconds: number }
  display?: ConnectionDisplay
  siteAddress?: true
  keyUrl?: string
  exchange?: { form: Record<string, Value> }
  renew?: { form: Record<string, Value>; beforeSeconds: number; keepAliveSeconds?: number; finalStatus: number[] }
  swap?: { form: Record<string, Value> }
  response: { key: string; expiresIn: string; renewal: string; renewalExpiresIn: string; scopes: string }
  key?: SecretRef
  baseUrl: string
  apply: { header: string; format: string }
  budget?: BudgetDecl
  session?: SessionSpec
}

/** The compiled `ErasureRuleOptions`. */
export interface ErasureRuleSpecOptions {
  tenant?: { body: string }
  requires?: string[]
  forbids?: string[]
}

export type ErasureRuleSpec = ErasureRuleSpecOptions &
  (
    | { eraseSubject: string; eraseSubjectFallback?: string }
    | { eraseTenant: true; eraseSubjectFallback?: never }
    | { removeConnection: true; eraseSubjectFallback?: never }
  )

export interface IntegrationSpec {
  name: string
  tenantPattern?: string
  signIn?: SignInSpec
  events?: EventsSpec
  connection?: ConnectionSpec
  erasure?: Record<string, ErasureRuleSpec>
}

export interface SourceSpec extends SourceBody {
  model: string
  version?: VersionSpec
}

export interface ErasureSpec {
  tenant?: string
  subject?: string
  subjectFallback?: string
  personal: string[]
}

/** Manifest key "integrations", by integration name. */
export type IntegrationMap = Record<string, IntegrationSpec>
/** Manifest key "sources", by table. */
export type SourceMap = Record<string, SourceSpec>
/** Manifest key "erasure", by table. */
export type ErasureMap = Record<string, ErasureSpec>

// ---------------------------------------------------------------------------
// Guards for the maps a deploy body carries. They check the parts a reader
// indexes by; the server validates the rest when it loads the manifest.
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>

function isJson(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

function isMapOf<T>(value: unknown, entry: (item: unknown) => item is T): value is Record<string, T> {
  return isJson(value) && Object.values(value).every(entry)
}

function blocksAreObjects(value: Json): boolean {
  return ["signIn", "events", "connection", "erasure"].every((key) => value[key] === undefined || isJson(value[key]))
}

/** An erasure rule: the optional settings of decision 38 each have their shape when written. */
function isErasureRuleSpec(value: unknown): value is ErasureRuleSpec {
  if (!isJson(value)) return false
  const { tenant, requires, forbids, eraseSubjectFallback } = value
  const tenantOk = tenant === undefined || (isJson(tenant) && typeof tenant["body"] === "string")
  const listsOk = [requires, forbids].every((list) => list === undefined || isStringArray(list))
  return tenantOk && listsOk && (eraseSubjectFallback === undefined || typeof eraseSubjectFallback === "string")
}

function rulesAreValid(value: Json): boolean {
  const rules = value["erasure"]
  return rules === undefined || (isJson(rules) && Object.values(rules).every(isErasureRuleSpec))
}

function isIntegrationSpec(value: unknown): value is IntegrationSpec {
  return isJson(value) && typeof value["name"] === "string" && blocksAreObjects(value) && rulesAreValid(value)
}

const isString = (item: unknown): item is string => typeof item === "string"

/** The `columns` of a source or child: an object whose `fromSession`, when written, maps column names to value names. */
function isColumnsSpec(value: unknown): boolean {
  return isJson(value) && (value["fromSession"] === undefined || isMapOf(value["fromSession"], isString))
}

function isShapeChild(value: unknown): value is ShapeChildSpec {
  return isJson(value) && isString(value["path"]) && (value["id"] === undefined || isString(value["id"])) && (value["map"] === undefined || isMapOf(value["map"], isString))
}

/** A shape's `children`, when written, is an object of child entries; the server checks the rest. */
function isShapeSpec(value: unknown): boolean {
  if (!isJson(value)) return false
  return value["children"] === undefined || isMapOf(value["children"], isShapeChild)
}

/** The shapes a source can carry: on its refetch, first copy and changes. */
function shapesAreValid(value: Json): boolean {
  return ["refetch", "firstCopy", "changes"].every((key) => {
    const block = value[key]
    return block === undefined || !isJson(block) || block["shape"] === undefined || isShapeSpec(block["shape"])
  })
}

function isSourceSpec(value: unknown): value is SourceSpec {
  return (
    isJson(value) &&
    shapesAreValid(value) &&
    typeof value["model"] === "string" &&
    typeof value["integration"] === "string" &&
    typeof value["id"] === "string" &&
    isColumnsSpec(value["columns"]) &&
    isStringArray(value["save"]) &&
    isStringArray(value["remove"]) &&
    isMapOf(value["map"], (path): path is string => typeof path === "string")
  )
}

function isErasureSpec(value: unknown): value is ErasureSpec {
  if (!isJson(value) || !isStringArray(value["personal"])) return false
  return [value["tenant"], value["subject"], value["subjectFallback"]].every((column) => column === undefined || typeof column === "string")
}

/** True for the `integrations` manifest map. */
export function isIntegrationMap(value: unknown): value is IntegrationMap {
  return isMapOf(value, isIntegrationSpec)
}

/** True for the `sources` manifest map. */
export function isSourceMap(value: unknown): value is SourceMap {
  return isMapOf(value, isSourceSpec)
}

/** True for the `erasure` manifest map. */
export function isErasureMap(value: unknown): value is ErasureMap {
  return isMapOf(value, isErasureSpec)
}
