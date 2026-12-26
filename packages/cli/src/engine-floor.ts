/**
 * The engine version a schema needs, checked before the engine is asked to apply it.
 *
 * Field bounds and model constraints compile to CHECK constraints that call helper functions in
 * the `_supatype` schema, and only the engine creates those helpers. A CLI that emits the call
 * against an engine that does not create the function produces this, three times, and then gives
 * up:
 *
 *     Failed to apply migration
 *     Caused by: error returned from database:
 *       function _supatype.richtext_text(jsonb) does not exist
 *
 * Which says nothing about the cause. A project on `latest` is fine; the exposed case is a pin,
 * `versions: { engine: "0.1.9" }`, where the CLI moved and the engine did not.
 *
 * The check is conditional on the schema, not a flat floor: a schema that declares no bounds and
 * no model constraints works on an older engine, and refusing it would break projects for a
 * feature they do not use.
 *
 * It reads the pin rather than asking a binary for its version, because the pin is what both paths
 * resolve from: the native provider downloads that version, and the docker provider tags the
 * compose image with it. An unpinned project runs the engine this CLI release pins
 * (release/images.json), which release-images.test.ts holds at or above every floor here, so there
 * is nothing to check.
 */
import { isJsonObject } from "@supatype/shared"
import type { ExtractedSchemaAstV2, FieldAstV2, ModelAstV2 } from "@supatype/schema-extract/schema-ast-v2"

/** First engine release that creates the `_supatype` constraint helpers (schema-engine v0.2.0). */
export const ENGINE_MIN_FOR_BOUNDS = "0.2.0"

/**
 * First engine release that emits the drafts and publishing layer (schema-engine v0.3.0).
 *
 * The failure this guards is silent rather than loud, which is why it is worth a check of its own:
 * an older engine does not reject `versions`, it ignores the key. The push succeeds, the model has
 * no snapshot table, and Studio saves drafts into nothing.
 */
export const ENGINE_MIN_FOR_VERSIONS = "0.3.0"

/**
 * First engine release that normalises a rich text column's contents (schema-engine v0.4.0).
 *
 * Silent in the same way `versions` is, and for a reason worth naming. The generated types accept
 * a plain string on the way in and promise a Lexical document on the way out, and a trigger is
 * what makes the second half true for every writer. An older engine emits no trigger and rejects
 * nothing, so the string is stored exactly as it was written and every later read returns
 * something the types say cannot happen.
 */
export const ENGINE_MIN_FOR_RICHTEXT_TRIGGER = "0.4.0"

/**
 * First engine release that has a `seed` subcommand (schema-engine v0.4.0).
 *
 * Unconditional, where everything else in this file is conditional on the schema. There is no way
 * to write a seed that does not need the subcommand, so there is nothing to read the project for
 * and nothing to point at. An older engine answers the request with a usage error about an
 * unrecognised argument, which names no part of the project and reads like a broken install.
 */
export const ENGINE_MIN_FOR_SEED = "0.4.0"

/**
 * First engine release that reads identity and generated columns (schema-engine v0.7.0).
 *
 * Silent, like `versions`: an older engine does not reject `identity` or `generated`, it ignores
 * them. An identity column would be a plain NOT NULL integer every insert then fails on, and a
 * generated one a plain column nothing fills.
 */
export const ENGINE_MIN_FOR_GENERATED_COLUMNS = "0.7.0"

/**
 * First engine release that reads `channels` and `realtime` and emits the realtime channel access
 * functions (the realtime private channels plan, section 14.2).
 *
 * Engine 0.11.0 is the release that carries stage A of the plan, and it was raised in the same
 * change that raised the engine pin in release/images.json. The release-images test holds the pin
 * at or above every `ENGINE_MIN_` floor, so the two cannot drift apart.
 *
 * Silent, like `versions`: an older engine does not reject the two keys, it drops them. The push
 * succeeds, no access function exists, and a project that declared its channels private has
 * channels nothing enforces.
 */
export const ENGINE_MIN_FOR_CHANNELS = "0.11.0"

/**
 * First engine release that reads `membership` and the `memberOf` rule and emits the
 * `_supatype.groups_of_<table>` and `_supatype.is_member_of_<table>` functions (schema-engine v0.14.0).
 *
 * Silent, like `versions`: an older engine ignores `membership` and cannot read a `memberOf` rule
 * at all. The push either fails with a parse error that names no part of the project, or, for a
 * model that only declares `membership`, succeeds and generates none of the helpers the rules and
 * hand-written functions call.
 */
export const ENGINE_MIN_FOR_MEMBER_OF = "0.14.0"

/**
 * First engine release that reads `tenanted` and generates the tenant column and the policies
 * keeping each tenant's rows to itself (schema-engine v0.16.0).
 *
 * Silent, and the most dangerous of these: an older engine ignores `tenanted`, so the push
 * succeeds with no tenant column and no isolation, and every signed-in caller the model's own rules
 * admit reads every tenant's rows.
 */
export const ENGINE_MIN_FOR_TENANTED = "0.16.0"

/**
 * First engine release that reads the blocks of a rich text field and of a `Blocks` field nested in
 * a block type, and holds the column to them with a CHECK (schema-engine v0.18.0).
 *
 * Silent, like `versions`: v0.17.1 parses such a schema without complaint. Its `richText` field
 * never reads `blocks`, and it writes no CHECK for any block, so the push succeeds and the column
 * takes any JSON.
 */
export const ENGINE_MIN_FOR_NESTED_BLOCKS = "0.18.0"

/**
 * The oldest engine this CLI runs at all (decision D3, local test round 3, N9). A bucket that names
 * no access mode leaves `public` out of the schema, and engine 0.7.0 fails on it with
 * ``missing field `public` ``, which says nothing about the cause.
 *
 * Unconditional, unlike the floors above: every schema this CLI writes is read by the engine, and
 * a bucket is not something a project can be expected to know it must avoid.
 */
export const ENGINE_MIN_FOR_CLI = "0.8.0"

/** A version as a release names it (`0.7.0`, `v0.8.0-rc.1`), not a tag such as `it-r3` or `latest`. */
function releaseVersion(text: string): string | undefined {
  return /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)$/.exec(text.trim())?.[1]
}

/**
 * The version an engine image's tag names: `supatype/schema-engine:v0.7.0` gives `0.7.0`. A digest
 * (`@sha256:...`) is dropped first, since its own `:` is not the tag's, and a registry's port
 * (`localhost:5000/...`) comes before the last `/`, so only a `:` after that starts a tag.
 */
export function engineImageVersion(image: string): string | undefined {
  const named = image.split("@")[0] ?? ""
  const colon = named.lastIndexOf(":")
  if (colon <= named.lastIndexOf("/")) return undefined
  return releaseVersion(named.slice(colon + 1))
}

/**
 * Refuse an engine older than {@link ENGINE_MIN_FOR_CLI}, naming where its version came from
 * (`from`) and what to change. A version that is not a release's (a binary built from source, an
 * image tagged `it-r3`) is the developer's own choice and passes.
 */
export function assertEngineVersionSupported(
  version: string | undefined,
  from: string,
  runs: "binary" | "image",
): void {
  const release = version === undefined ? undefined : releaseVersion(version)
  if (release === undefined || compareVersions(release, ENGINE_MIN_FOR_CLI) >= 0) return
  // Only a compose push runs an image: native dev and the host binary never read SUPATYPE_ENGINE_IMAGE.
  const image = runs === "image" ? ", or name a newer engine image in SUPATYPE_ENGINE_IMAGE" : ""
  throw engineTooOld(release, from, `Pin versions.engine to ${ENGINE_MIN_FOR_CLI} or newer in supatype.config.ts${image}.`)
}

/** The one refusal for an engine older than {@link ENGINE_MIN_FOR_CLI}, with what to do about it. */
function engineTooOld(version: string, from: string, remedy: string): Error {
  return new Error(
    `This CLI needs Supatype engine ${ENGINE_MIN_FOR_CLI} or newer, and ${from} is engine ${version}, which ` +
      `cannot read the schema this CLI writes. ${remedy}`,
  )
}

/**
 * Refuse an engine that itself reports a version older than {@link ENGINE_MIN_FOR_CLI}: its
 * `capabilities` answer, its `--version`, or a server's answer for its engine. The fast path above
 * reads the pin or the image tag; a tag such as `latest` names no version, so the engine that runs
 * is asked too (engine-ownership-gate.ts). A development build reports the next release with `-dev`
 * and passes. An answer with no version says nothing to compare, and passes.
 */
export function assertReportedEngineVersion(reported: string | undefined, from: string, remedy: string): void {
  const version = reported === undefined ? undefined : /(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)/.exec(reported)?.[1]
  if (version === undefined || compareVersions(version, ENGINE_MIN_FOR_CLI) >= 0) return
  throw engineTooOld(version, from, remedy)
}

/**
 * Compare two dotted versions numerically. Returns <0, 0 or >0.
 *
 * Pre-release suffixes are dropped before comparing, so `0.2.0-rc.1` counts as `0.2.0`. That is
 * deliberate: a release candidate of the engine that creates the helpers does create them, and
 * refusing it would send someone testing a pre-release down a false trail.
 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string): number[] =>
    v
      .trim()
      .replace(/^v/, "")
      .split("-")[0]!
      .split(".")
      .map((n) => Number.parseInt(n, 10))
      .map((n) => (Number.isNaN(n) ? 0 : n))
  const left = parts(a)
  const right = parts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** Field paths in the schema that declare a bound, as `model.field`, for naming them in an error. */
function fieldsWithBounds(models: ModelAstV2[]): string[] {
  const found: string[] = []
  for (const model of models) {
    for (const [fieldName, field] of Object.entries(model.fields)) {
      if (Object.keys(field.validation ?? {}).length > 0) found.push(`${model.name}.${fieldName}`)
    }
  }
  return found
}

/** Models declaring a constraint, which compiles to a table-level CHECK. */
function modelsWithConstraints(models: ModelAstV2[]): string[] {
  return models
    .filter((model) => (model.annotations.db.constraints ?? []).length > 0)
    .map((model) => model.name)
}

/**
 * Everything in the schema that needs {@link ENGINE_MIN_FOR_BOUNDS}, or an empty array.
 *
 * Exported for the error message and for tests: a check nobody can see the input of is a check
 * that gets deleted the first time it is inconvenient.
 */
export function boundsRequiringHelpers(ast: ExtractedSchemaAstV2): string[] {
  return [...fieldsWithBounds(ast.models), ...modelsWithConstraints(ast.models)]
}

/** Rich text fields, which need a trigger only a new enough engine emits. */
export function fieldsNeedingRichTextTrigger(ast: ExtractedSchemaAstV2): string[] {
  const found: string[] = []
  for (const model of ast.models) {
    for (const [fieldName, field] of Object.entries(model.fields)) {
      if (field.kind === "richText") found.push(`${model.name}.${fieldName}`)
    }
  }
  return found
}

/**
 * The paths needing {@link ENGINE_MIN_FOR_NESTED_BLOCKS} at and below `field`: rich text that
 * declares blocks, and any `Blocks` field that is itself inside a block type.
 */
function nestedBlockPaths(path: string, field: FieldAstV2, insideBlock: boolean): string[] {
  const blocks = field.blocks ?? []
  const declares = (field.kind === "richText" && blocks.length > 0) || (field.kind === "blocks" && insideBlock)
  const below = blocks.flatMap((block) =>
    Object.entries(block.fields).flatMap(([name, nested]) =>
      nestedBlockPaths(`${path}.${block.name}.${name}`, nested, true),
    ),
  )
  return declares ? [path, ...below] : below
}

/** Rich text fields declaring blocks and nested `Blocks` fields, which an older engine leaves unchecked. */
export function fieldsDeclaringNestedBlocks(ast: ExtractedSchemaAstV2): string[] {
  return ast.models.flatMap((model) =>
    Object.entries(model.fields).flatMap(([name, field]) => nestedBlockPaths(`${model.name}.${name}`, field, false)),
  )
}

/** Identity and generated columns, which an older engine ignores. */
export function fieldsGeneratedByTheDatabase(ast: ExtractedSchemaAstV2): string[] {
  const found: string[] = []
  for (const model of ast.models) {
    for (const [fieldName, field] of Object.entries(model.fields)) {
      if (field["identity"] !== undefined || field["generated"] !== undefined) {
        found.push(`${model.name}.${fieldName}`)
      }
    }
  }
  return found
}

/** Models declaring `versions`, which needs a whole layer only a new enough engine emits. */
export function modelsRequiringVersions(ast: ExtractedSchemaAstV2): string[] {
  return ast.models
    .filter((model) => model.options["versions"] !== undefined)
    .map((model) => model.name)
}

/** Whether a parsed node holds a `memberOf` rule anywhere beneath it. */
function containsMemberOfRule(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(containsMemberOfRule)
  if (!isJsonObject(node)) return false
  return node["type"] === "memberOf" || Object.values(node).some(containsMemberOfRule)
}

/** Models that declare `membership` or use `MemberOf<>` in a rule, which an older engine cannot read. */
export function modelsRequiringMemberOf(ast: ExtractedSchemaAstV2): string[] {
  return ast.models
    .filter(
      (model) =>
        model.options["membership"] !== undefined || containsMemberOfRule(model.annotations.platform),
    )
    .map((model) => model.name)
}

/** Models that declare `tenanted`, which an older engine ignores, isolating nothing. */
export function modelsRequiringTenancy(ast: ExtractedSchemaAstV2): string[] {
  return ast.models.filter((model) => model.options["tenanted"] !== undefined).map((model) => model.name)
}

/**
 * What in the schema needs the channels floor: each declared channel by name, and `realtime.channels`
 * when the config states a mode, since an older engine drops that key too.
 */
export function schemaChannelDeclarations(ast: ExtractedSchemaAstV2): string[] {
  return [
    ...(ast.channels ?? []).map((channel) => channel.name),
    ...(ast.realtime === undefined ? [] : ["realtime.channels"]),
  ]
}

/**
 * One thing a schema can declare that an older engine cannot apply.
 *
 * A table rather than a second copy of the check, because there will be a third: every feature that
 * puts something in the database which only the engine creates lands here, and the shape of the
 * refusal should not be rewritten each time.
 */
interface EngineRequirement {
  /** First engine release that can apply it. */
  since: string
  /** What in this schema needs it, named so the message can point at it. */
  declaredBy: (ast: ExtractedSchemaAstV2) => string[]
  /** What the author wrote. */
  feature: string
  /** What happens if it is applied anyway, in the words the failure would use. */
  consequence: string
}

const ENGINE_REQUIREMENTS: EngineRequirement[] = [
  {
    since: ENGINE_MIN_FOR_BOUNDS,
    declaredBy: boundsRequiringHelpers,
    feature: "bounds",
    consequence:
      `Bounds compile to CHECK constraints that call helpers in the _supatype schema, and only ` +
      `engine ${ENGINE_MIN_FOR_BOUNDS}+ creates them. Applying this would fail inside Postgres ` +
      `with "function _supatype.richtext_text(jsonb) does not exist".`,
  },
  {
    since: ENGINE_MIN_FOR_VERSIONS,
    declaredBy: modelsRequiringVersions,
    feature: "`versions`",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_VERSIONS}+ emits the snapshot tables, the draft views and the ` +
      `publish functions. An older engine ignores the declaration and applies the rest, so the ` +
      `push reports success and you get a model with no history, no drafts and an editor that ` +
      `saves into nothing. That silence is the reason this refuses.`,
  },
  {
    since: ENGINE_MIN_FOR_RICHTEXT_TRIGGER,
    declaredBy: fieldsNeedingRichTextTrigger,
    feature: "rich text columns",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_RICHTEXT_TRIGGER}+ emits the trigger that turns a plain ` +
      `string written into one of these columns into a Lexical document. The generated types ` +
      `accept a string on the way in and promise a document on the way out, and the trigger is ` +
      `the only thing that makes the second half true. Without it the string is stored as it ` +
      `was written and a later read returns what the types say is impossible.`,
  },
  {
    since: ENGINE_MIN_FOR_GENERATED_COLUMNS,
    declaredBy: fieldsGeneratedByTheDatabase,
    feature: "identity and generated columns",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_GENERATED_COLUMNS}+ reads them. An older engine ignores ` +
      `\`identity\` and \`generated\` and applies the rest, so an identity column becomes a plain ` +
      `NOT NULL integer every insert fails on, and a generated one a plain column nothing fills.`,
  },
  {
    since: ENGINE_MIN_FOR_CHANNELS,
    declaredBy: schemaChannelDeclarations,
    feature: "realtime channels",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_CHANNELS}+ emits the functions the realtime service asks before it ` +
      `admits a join, a broadcast or a presence update. An older engine drops \`channels\` and \`realtime\` ` +
      `and applies the rest, so the push reports success while the channels you declared as private ` +
      `are open: it enforces nothing. That silence is the reason this refuses.`,
  },
  {
    since: ENGINE_MIN_FOR_MEMBER_OF,
    declaredBy: modelsRequiringMemberOf,
    feature: "`membership` or `MemberOf<>`",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_MEMBER_OF}+ reads them and creates the _supatype.groups_of_<table> and ` +
      `_supatype.is_member_of_<table> functions the rules call. An older engine ignores \`membership\` and ` +
      `cannot parse a \`memberOf\` rule, so the push fails on a schema it does not recognise, or ` +
      `succeeds with none of the helpers your rules and functions depend on.`,
  },
  {
    since: ENGINE_MIN_FOR_TENANTED,
    declaredBy: modelsRequiringTenancy,
    feature: "`tenanted`",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_TENANTED}+ adds the tenant column and the policies that keep ` +
      `each tenant's rows to itself. An older engine ignores \`tenanted\` and applies the rest, so ` +
      `the push reports success while every signed-in caller reads every tenant's rows. That ` +
      `silence is the reason this refuses.`,
  },
  {
    since: ENGINE_MIN_FOR_NESTED_BLOCKS,
    declaredBy: fieldsDeclaringNestedBlocks,
    feature: "blocks inside rich text or inside another block",
    consequence:
      `Only engine ${ENGINE_MIN_FOR_NESTED_BLOCKS}+ reads them and holds the column to the blocks it ` +
      `declares. An older engine does not refuse the schema: it ignores a rich text field's blocks, ` +
      `adds no CHECK for any block and applies the rest, so the push reports success while the ` +
      `column accepts any JSON. That silence is the reason this refuses.`,
  },
]

/**
 * Refuse a push whose schema needs something this engine cannot apply.
 *
 * Takes the pin from `versions.engine`, or undefined when unpinned. See the note above on why
 * that is the right source rather than the binary's own `--version`.
 */
/**
 * Whether a pin can be compared at all.
 *
 * Unpinned runs the CLI release's own engine pin, and `local` points at a build whose version the
 * config does not know. Neither can be compared, and neither is the case that breaks.
 */
function comparable(pin: string | undefined): pin is string {
  return pin !== undefined && pin !== "local"
}

/**
 * The parts every refusal here shares: what is needed, and what to do about it.
 *
 * One builder rather than one per check, because the remedy is the only part of this message
 * anyone acts on, and a second copy is a second place for it to go stale.
 */
function refusal(parts: { needs: string; since: string; pinned: string; body: string }): string {
  return (
    `${parts.needs}, which needs schema-engine ${parts.since} or newer, and this project ` +
    `pins ${parts.pinned}.\n\n` +
    `${parts.body}\n\n` +
    `Raise or remove the pin in supatype.config.ts:\n` +
    `  versions: { engine: "${parts.since}" }   // or omit it to track latest`
  )
}

export function assertEngineSupportsSchema(
  ast: ExtractedSchemaAstV2,
  pinnedEngineVersion: string | undefined,
): void {
  if (!comparable(pinnedEngineVersion)) return

  for (const requirement of ENGINE_REQUIREMENTS) {
    if (compareVersions(pinnedEngineVersion, requirement.since) >= 0) continue

    const needed = requirement.declaredBy(ast)
    if (needed.length === 0) continue

    const shown = needed.slice(0, 3).join(", ")
    const more = needed.length > 3 ? `, and ${needed.length - 3} more` : ""
    throw new Error(
      refusal({
        needs: `This schema declares ${requirement.feature}`,
        since: requirement.since,
        pinned: pinnedEngineVersion,
        body: `  Declared on: ${shown}${more}\n\n${requirement.consequence}`,
      }),
    )
  }
}

/**
 * First realtime release that enforces a declared channel: it asks the access functions the engine
 * emits before it admits a join, a broadcast or a presence update, and names itself in its first
 * frame (v0.9.2 has neither). Only the native path reads `versions.realtime`; a compose stack runs
 * the image of the CLI's own release.
 *
 * Silent in the way {@link ENGINE_MIN_FOR_CHANNELS} is, from the other side: an older realtime
 * does not reject the channels, it never learns of them. The push succeeds and a client that asks
 * for a private channel is refused `unsupported_server` (FF-34, 2026-11-23 e2e run).
 */
export const REALTIME_MIN_FOR_CHANNELS = "0.9.3"

/**
 * Refuse a schema that declares channels when the realtime this project pins is older than
 * {@link REALTIME_MIN_FOR_CHANNELS}. Unpinned runs the CLI release's own realtime and `local` a
 * build the config cannot date, so neither is compared (see {@link comparable}).
 */
export function assertRealtimeSupportsSchema(
  ast: ExtractedSchemaAstV2,
  pinnedRealtimeVersion: string | undefined,
): void {
  if (!comparable(pinnedRealtimeVersion)) return
  if (compareVersions(pinnedRealtimeVersion, REALTIME_MIN_FOR_CHANNELS) >= 0) return

  const needed = schemaChannelDeclarations(ast)
  if (needed.length === 0) return

  const shown = needed.slice(0, 3).join(", ")
  const more = needed.length > 3 ? `, and ${needed.length - 3} more` : ""
  throw new Error(
    `This schema declares realtime channels, which needs realtime ${REALTIME_MIN_FOR_CHANNELS} or newer, ` +
      `and this project pins ${pinnedRealtimeVersion}.\n\n` +
      `  Declared on: ${shown}${more}\n\n` +
      `Only realtime ${REALTIME_MIN_FOR_CHANNELS}+ enforces a channel. An older one does not know the ` +
      `channels exist, so the push reports success and every client that joins a private channel is ` +
      `refused \`unsupported_server\`. That is the reason this refuses.\n\n` +
      `Raise or remove the pin in supatype.config.ts:\n` +
      `  versions: { realtime: "${REALTIME_MIN_FOR_CHANNELS}" }   // or omit it to run this CLI's own`,
  )
}

/**
 * Why the pinned engine cannot run a seed, or undefined when it can.
 *
 * Returns rather than throws, because the seed command answers in exit codes and this is a `2`:
 * the run could not start, alongside a missing builder or an unreachable database, rather than a
 * `1` where the seed itself was wrong.
 */
export function seedUnsupportedByPinnedEngine(
  pinnedEngineVersion: string | undefined,
): string | undefined {
  if (!comparable(pinnedEngineVersion)) return undefined
  if (compareVersions(pinnedEngineVersion, ENGINE_MIN_FOR_SEED) >= 0) return undefined

  return refusal({
    needs: "Seeding is done by the engine",
    since: ENGINE_MIN_FOR_SEED,
    pinned: pinnedEngineVersion,
    body:
      `An engine older than ${ENGINE_MIN_FOR_SEED} has no \`seed\` subcommand. It would answer ` +
      `this run with a usage error about an unrecognised argument, which names nothing about ` +
      `your project and reads like a broken install.`,
  })
}
