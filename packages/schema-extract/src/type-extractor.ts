import { existsSync, readFileSync, realpathSync } from "node:fs"
import { createHash } from "node:crypto"
import { dirname, isAbsolute, relative, resolve } from "node:path"
import ts from "typescript"
import { isJsonObject, isNumber, isOneOf, parseJsonObject, type EmailValue } from "@supatype/shared"
import type { AuthUserOnDelete, ModelMeta } from "@supatype/types"
import { isIdentityDependent } from "./cache-identity-scope.js"
import { resolveRelationColumns } from "./relation-columns.js"
import { DEFAULT_ROWS_PER_CALL, HOOK_EVENTS, MAX_ROWS_PER_CALL, isAfterHookEvent } from "./hook-events.js"
import { assertMcpIsServable, assertToolPrefixesAreUnique, type ParsedMcpChild, type ParsedModelChildren, type ParsedModelMcp } from "./model-mcp.js"
import { assertChildrenAreServable, resolveModelChildren } from "./model-mcp-children.js"
import { assertSourceShape } from "./model-source.js"
import { refuseBareValues } from "./access-values.js"
import { assertErasureIsServable, ERASURE_KEYS, type ParsedModelErasure } from "./model-erasure.js"
import { assertSiteIsServable, SITE_KEYS, type ParsedModelSite } from "./model-site.js"
import {
  assertWebhookNamesAreUnique,
  assertWebhooksAreServable,
  type ParsedModelWebhook,
} from "./model-webhooks.js"
import {
  assertEmailFieldsAreServable,
  assertEmailsAreDeclared,
  isEmailKey,
  type EmailKey,
  type ParsedModelEmail,
} from "./model-emails.js"
import type { ParsedCondition } from "./email-conditions.js"
import { assertVersionIncludesAreServable } from "./model-versions-include.js"
import { assertWriteRulesAreServable } from "./write-rules.js"
import {
  buildMcpTools,
  generatedToolNames,
  type ParsedInputField,
  type ParsedInputType,
  type ParsedMcpTool,
} from "./mcp-tools.js"
import {
  applyImportRename,
  createResolveContext,
  needsChecker,
  resolveTypeNode,
  tryResolveTypeReference,
  unknownTypeError,
  type ResolveContext,
} from "./type-resolver.js"

import {
  emitField,
  emitModel,
  emitSchema,
  defaultPgTypeForKind,
  isFieldKind,
  scalar,
  type BlockDefinitionAst,
  type BlockPreviewAst,
  type ExtractedChannelAst,
  type ExtractedTopicAst,
  type ExtractedQueueAst,
  type ExtractedSchemaAstV2,
  type ExtractedStorageBucketAst,
  type FieldAnnotations,
  type FieldAstV2,
  type KernelFieldFacts,
  type IdentityAst,
  type ModelErasureAst,
  type ModelSiteAst,
  type ModelWebhooksAst,
  type ModelEmailsAst,
  type ModelMcpAst,
  type ModelMcpChildAst,
  type ParsedField,
} from "./schema-ast-v2.js"
import {
  assertChannelsDoNotOverlap,
  channelWarnings,
  collectChannels,
  IDENTIFIER,
  parseEventRule,
  parseParamOperand,
  parsePayloadRule,
  refuseChannelOnlyNodes,
} from "./channel-extractor.js"
import { assertTopicsAreDistinct, collectTopics } from "./topic-extractor.js"
import { assertQueuesAreDistinct, collectQueues } from "./queue-extractor.js"
import { fieldWriteWiderThanReadWarnings } from "./field-rule-warnings.js"
import { jsonTypeArgText } from "./json-type-text.js"
import { callerOwnedIds } from "./owner-default.js"
import { compileBounds, measureFormFor, type DeclaredBounds } from "./field-bounds.js"

export type { ExtractedSchemaAstV2 as ExtractedSchemaAst, ExtractedStorageBucketAst } from "./schema-ast-v2.js"

interface FieldParseContext {
  autoLocalize?: boolean
  /** The field is one of a block's own: a `NotLocalized<>` on it is kept on the wire for the pass that localises blocks. */
  inBlock?: boolean
  /** The model being read, so a warning can name the field in full. */
  modelName?: string
  /** Where a field the extractor could only store as jsonb is reported. */
  warnings?: string[]
}

/**
 * Say that a field's TypeScript type has no column type of its own, so it is stored as jsonb.
 *
 * Changing the mapping would change the column of every existing schema, so it is reported
 * instead: a single string literal such as "outbid" lands here and is easy to take for text.
 */
function noteJsonFallback(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  context: FieldParseContext,
  fieldName: string,
): void {
  if (context.warnings === undefined) return
  const where = context.modelName === undefined ? fieldName : `${context.modelName}.${fieldName}`
  context.warnings.push(
    `Field "${where}" has the TypeScript type ${typeNode.getText(sourceFile)}, which has no column type, ` +
      "so it is stored as jsonb. Use string for text, a union of string literals for an enum, " +
      "or JSON if jsonb is what you mean.",
  )
}

export function extractSchemaAstFromTypes(
  schemaPath: string,
  cwd: string = process.cwd(),
): ExtractedSchemaAstV2 | null {
  const absPath = resolve(cwd, schemaPath)
  if (!existsSync(absPath)) {
    throw new Error(`Schema file not found: ${absPath}`)
  }

  return extractSchemaAstFromSources(loadSchemaSourceFiles(absPath), { projectRoot: resolve(cwd) })
}

/** Where the extractor reads from when the schema is not on disk: Cloud's compile holds the files in memory. */
export interface SourceReader {
  exists(absolutePath: string): boolean
  read(absolutePath: string): string
}

/** What the extractor needs of the project besides the parsed source files. */
export interface ExtractContext {
  projectRoot: string
  /** Reads a project file a `McpTool` names (`sqlFile`); undefined means the disk. */
  readFile?: (absolutePath: string) => string | undefined
}

/** Parse every file of the schema graph the entry reaches, reading through `reader`. */
export function loadSourceFilesFrom(entryPath: string, reader: SourceReader): ts.SourceFile[] {
  return walkSources(entryPath, reader).map((abs) =>
    ts.createSourceFile(abs, reader.read(abs), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS),
  )
}

/** The AST of already parsed schema source files. The disk entry point and Cloud's compile both end here. */
export function extractSchemaAstFromSources(
  sourceFiles: ts.SourceFile[],
  context: ExtractContext,
): ExtractedSchemaAstV2 | null {
  const resolveCtx = createResolveContext(sourceFiles)
  const bucketAliases = new Map<string, string>()
  const bucketsById = new Map<string, ExtractedStorageBucketAst>()
  for (const sourceFile of sourceFiles) {
    const bucketContext = collectBucketContext(sourceFile, resolveCtx)
    for (const [alias, bucketId] of bucketContext.aliases) {
      bucketAliases.set(alias, bucketId)
    }
    for (const [bucketId, bucket] of bucketContext.bucketsById) {
      const existing = bucketsById.get(bucketId)
      if (existing !== undefined && !bucketsEqual(existing, bucket)) {
        throw new Error(
          `Conflicting Bucket<> declarations for id "${bucketId}". Use a single export per bucket id.`,
        )
      }
      bucketsById.set(bucketId, bucket)
    }
  }

  const blockAliases = collectBlockAliases(sourceFiles, bucketAliases, bucketsById, resolveCtx)

  const models: ExtractedSchemaAstV2["models"] = []
  const warnings: string[] = []

  for (const sourceFile of sourceFiles) {
    for (const stmt of sourceFile.statements) {
      if (!ts.isTypeAliasDeclaration(stmt)) continue
      if (!hasExportModifier(stmt)) continue
      if (!ts.isTypeReferenceNode(stmt.type)) continue
      const modelTypeName = stmt.type.typeName.getText(sourceFile)
      if (modelTypeName !== "Model" && modelTypeName !== "LocalizedModel") continue
      const [fieldsArg, optionsArg] = stmt.type.typeArguments ?? []
      if (!fieldsArg) continue
      const fieldsLiteral = unwrapModelFields(fieldsArg, sourceFile, resolveCtx)
      if (!fieldsLiteral) continue

      const metaArg = resolveModelOptions(optionsArg, sourceFile, resolveCtx, stmt.name.text)
      const metaHints = parseMetaLiteral(metaArg, sourceFile, resolveCtx, stmt.name.text)
      const fieldContext: FieldParseContext = {
        autoLocalize: modelTypeName === "LocalizedModel" || metaHints.autoLocalize === true,
        modelName: stmt.name.text,
        warnings,
      }

      const fields: Record<string, FieldAstV2> = {}
      for (const member of fieldsLiteral.members) {
        if (!ts.isPropertySignature(member) || !member.type) continue
        const name = getPropertyName(member.name)
        if (!name) continue
        if (member.questionToken !== undefined) refuseQuestionToken(member.type, stmt.name.text, name)
        fields[name] = parseFieldType(
          name,
          member.type,
          sourceFile,
          blockAliases,
          bucketAliases,
          bucketsById,
          fieldContext,
          resolveCtx,
        )
      }

      const {
        tableName,
        access,
        options,
        indexes,
        constraints,
        hooks,
        validators,
        searchFields,
        cache,
        mcp,
        source,
        erasure,
        children,
        site,
        webhooks,
        emails,
      } =
        parseModelMeta(
        metaArg,
        sourceFile,
        stmt.name.text,
        fieldsArg,
        fields,
        resolveCtx,
        warnings,
      )

      models.push(
        emitModel(
          stmt.name.text,
          withUuidKeyDefaults(fields, access["create"]),
          options,
          tableName,
          access,
          indexes,
          hooks,
          constraints,
          validators,
          searchFields,
          cache,
          mcp,
          source,
          erasure,
          children,
          site,
          webhooks,
          emails,
        ),
      )
    }
  }

  if (models.length === 0) return null

  resolveRelationColumns(models)
  const channels = extractChannels(sourceFiles, resolveCtx)
  const topics = extractTopics(sourceFiles, resolveCtx)
  const queues = extractQueues(sourceFiles, resolveCtx)
  refuseChannelOnlyRules(models, bucketsById)
  assertToolPrefixesAreUnique({ models })
  assertWebhookNamesAreUnique({ models })
  assertWriteRulesAreServable({ models })
  assertEmailFieldsAreServable({ models })
  assertChildrenAreServable({ models })
  assertVersionIncludesAreServable({ models })
  const mcpTools = buildMcpTools(
    sourceFiles.flatMap((sourceFile) => collectMcpTools(sourceFile, resolveCtx)),
    { projectRoot: context.projectRoot, taken: generatedToolNames({ models }), ...(context.readFile !== undefined && { readFile: context.readFile }) },
  )

  const storageBuckets =
    bucketsById.size > 0 ? [...bucketsById.values()].sort((a, b) => a.id.localeCompare(b.id)) : undefined

  let localeConfig: { locales: string[]; defaultLocale: string } | undefined
  for (const sourceFile of sourceFiles) {
    const found = collectLocaleConfig(sourceFile)
    if (!found) continue
    if (localeConfig !== undefined) {
      throw new Error(
        "Conflicting LocaleConfig declarations. Export at most one `localeConfig` type alias.",
      )
    }
    localeConfig = found
  }

  return emitSchema(models, {
    ...(storageBuckets !== undefined && storageBuckets.length > 0 && { storageBuckets }),
    channels,
    topics,
    queues,
    mcpTools: mcpTools.tools,
    mcpSqlTools: mcpTools.sql,
    warnings: [...warnings, ...fieldWriteWiderThanReadWarnings(models), ...channelWarnings(channels)],
    ...(localeConfig !== undefined && {
      locales: localeConfig.locales,
      defaultLocale: localeConfig.defaultLocale,
    }),
  })
}

/** Every `Channel<>` in the schema, refused if two can match one topic. */
function extractChannels(
  sourceFiles: readonly ts.SourceFile[],
  resolveCtx: ResolveContext,
): ExtractedChannelAst[] {
  const channels = sourceFiles.flatMap((sourceFile) =>
    collectChannels(sourceFile, (node) => parseAccessRule(node, sourceFile, resolveCtx)),
  )
  assertChannelsDoNotOverlap(channels)
  return channels
}

/** Every `Topic<>` in the schema, refused if two become one table. */
function extractTopics(sourceFiles: readonly ts.SourceFile[], resolveCtx: ResolveContext): ExtractedTopicAst[] {
  const topics = sourceFiles.flatMap((sourceFile) =>
    collectTopics(sourceFile, (node) => parseAccessRule(node, sourceFile, resolveCtx)),
  )
  assertTopicsAreDistinct(topics)
  return topics
}

/** Every `Queue<>` in the schema, refused if two share a name in the database or on the client. */
function extractQueues(sourceFiles: readonly ts.SourceFile[], resolveCtx: ResolveContext): ExtractedQueueAst[] {
  const queues = sourceFiles.flatMap((sourceFile) =>
    collectQueues(sourceFile, (node) => parseAccessRule(node, sourceFile, resolveCtx)),
  )
  assertQueuesAreDistinct(queues)
  return queues
}

/** `Param<>`, `Event<>` and `Payload<>` mean something only in a channel's rules. */
function refuseChannelOnlyRules(
  models: ExtractedSchemaAstV2["models"],
  bucketsById: Map<string, ExtractedStorageBucketAst>,
): void {
  for (const model of models) {
    refuseChannelOnlyNodes(`model "${model.name}"`, [model.annotations.platform.access, model.annotations.db.constraints])
  }
  for (const [id, bucket] of bucketsById) refuseChannelOnlyNodes(`bucket "${id}"`, bucket.access)
}

/**
 * A `?` on a model field reads as "nullable" but the column comes out NOT NULL, because nullability
 * is carried by `Optional<>`, not by the property. Refuse it so the two never disagree silently.
 */
function refuseQuestionToken(type: ts.TypeNode, modelName: string, fieldName: string): never {
  // From the field's own file: a field can come from another one through an intersection.
  const typeText = type.getText()
  throw new Error(
    `${modelName}.${fieldName} is declared with \`?\`, which Supatype does not read as nullable. ` +
      `Write \`${fieldName}: Optional<${typeText}>\` for a nullable column, or drop the \`?\` for a required one.`,
  )
}

const GEO_SHAPES = ["point", "polygon", "linestring"] as const

/** The shape of `Geo<"polygon">`; a bare `Geo` is a point. */
function parseGeoShape(arg: ts.TypeNode | undefined, fieldName: string, sourceFile: ts.SourceFile): string {
  if (arg === undefined) return "point"
  const shape = literalStringType(arg)
  if (shape !== null && isOneOf(GEO_SHAPES)(shape)) return shape
  throw new Error(
    `Field "${fieldName}": Geo<${arg.getText(sourceFile)}> is not a shape Geo has. Use point, polygon or linestring.`,
  )
}

export interface SchemaSourceFile {
  relativePath: string
  absolutePath: string
  sha256: string
  bytes: number
}

export interface SchemaSourceGraph {
  entryPoint: string
  files: SchemaSourceFile[]
}

/**
 * The project root as a real path, so it compares with the real paths of the files under it. A
 * root reached through a symlink (macOS `/var` is `/private/var`) otherwise puts every file "outside".
 */
function realProjectRoot(projectRoot: string): string {
  const root = resolve(projectRoot)
  return existsSync(root) ? realpathSync(root) : root
}

export function collectSchemaSourcePaths(entryAbsPath: string, projectRoot: string): SchemaSourceGraph {
  const root = realProjectRoot(projectRoot)
  const entryReal = realpathSync(entryAbsPath)
  const entryPoint = relative(root, entryReal).replace(/\\/g, "/")
  if (entryPoint.startsWith("..")) {
    throw new Error(`Schema entry must be under project root: ${entryAbsPath}`)
  }

  const absolutePaths = walkSchemaSourceAbsPaths(entryReal)
  const files: SchemaSourceFile[] = []

  for (const abs of absolutePaths) {
    const real = realpathSync(abs)
    const rel = relative(root, real).replace(/\\/g, "/")
    if (rel.startsWith("..")) {
      throw new Error(`Schema source escapes project root: ${abs}`)
    }
    const content = readFileSync(real)
    files.push({
      relativePath: rel,
      absolutePath: real,
      sha256: createHash("sha256").update(content).digest("hex"),
      bytes: content.length,
    })
  }

  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  return { entryPoint, files }
}

/** Every schema source file the entry reaches through relative imports, entry first. */
export function walkSchemaSourceAbsPaths(entryPath: string): string[] {
  return walkSources(entryPath, DISK_READER)
}

const DISK_READER: SourceReader = {
  exists: (path) => existsSync(path),
  read: (path) => readFileSync(path, "utf8"),
}

function walkSources(entryPath: string, reader: SourceReader): string[] {
  const visited = new Set<string>()
  const paths: string[] = []
  const queue: string[] = [entryPath]

  while (queue.length > 0) {
    const currentPath = queue.shift()
    if (!currentPath) continue
    if (visited.has(currentPath)) continue
    visited.add(currentPath)
    if (!reader.exists(currentPath)) continue
    paths.push(currentPath)

    const sourceText = reader.read(currentPath)
    const sourceFile = ts.createSourceFile(currentPath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const baseDir = dirname(currentPath)
    for (const stmt of sourceFile.statements) {
      let specifier: string | undefined
      if (ts.isExportDeclaration(stmt)) {
        if (!stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
        specifier = stmt.moduleSpecifier.text
      } else if (ts.isImportDeclaration(stmt)) {
        if (!stmt.moduleSpecifier || !ts.isStringLiteral(stmt.moduleSpecifier)) continue
        specifier = stmt.moduleSpecifier.text
      } else {
        continue
      }
      if (!specifier.startsWith(".")) continue
      const nextPath = resolveTypeModulePath(baseDir, specifier, reader)
      if (!nextPath) continue
      if (!visited.has(nextPath)) queue.push(nextPath)
    }
  }

  return paths
}

function loadSchemaSourceFiles(entryPath: string): ts.SourceFile[] {
  return loadSourceFilesFrom(entryPath, DISK_READER)
}

export function resolveTypeModulePath(fromDir: string, specifier: string, reader: SourceReader): string | null {
  const basePath = isAbsolute(specifier) ? specifier : resolve(fromDir, specifier)
  const candidates = specifier.endsWith(".js")
    ? [
        basePath,
        basePath.replace(/\.js$/i, ".ts"),
        basePath.replace(/\.js$/i, ".tsx"),
        basePath.replace(/\.js$/i, ".d.ts"),
      ]
    : [
        basePath,
        `${basePath}.ts`,
        `${basePath}.tsx`,
        `${basePath}.d.ts`,
        resolve(basePath, "index.ts"),
        resolve(basePath, "index.tsx"),
        resolve(basePath, "index.d.ts"),
      ]

  for (const candidate of candidates) {
    if (reader.exists(candidate)) return candidate
  }
  return null
}

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false
  return (ts.getModifiers(node)?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword) ?? false)
}

function getPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text
  return null
}

/**
 * Known @supatype/types intersection mixins and the field source text they contribute.
 * Used when a mixin type can't be resolved from the local alias registry
 * (it comes from the external @supatype/types package, not a local file).
 */
const KNOWN_MIXIN_SOURCES: Record<string, string> = {
  Timestamps: "{ created_at: ServerDefault<Date>; updated_at: ServerDefault<Date> }",
  SoftDelete: "{ deleted_at: Optional<Date> }",
  Publishable: "{ published_at: Optional<Date> }",
}

function synthesizeTypeLiteralMembers(source: string): ts.TypeElement[] {
  const synth = ts.createSourceFile(
    "__synth__.ts",
    `type __T__ = ${source}`,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  )
  const decl = synth.statements[0]
  if (!decl || !ts.isTypeAliasDeclaration(decl) || !ts.isTypeLiteralNode(decl.type)) return []
  return [...decl.type.members]
}

/**
 * `fields` with a known mixin's fields appended, leaving out any the model already declares: a
 * column the model states itself keeps the shape it stated.
 */
function withMixinFields(fields: ts.TypeLiteralNode, mixin: string): ts.TypeLiteralNode {
  const declared = new Set(
    fields.members.flatMap((member) => (member.name ? [getPropertyName(member.name)] : [])),
  )
  const added = synthesizeTypeLiteralMembers(KNOWN_MIXIN_SOURCES[mixin] ?? "{}").filter(
    (member) => !member.name || !declared.has(getPropertyName(member.name)),
  )
  return ts.factory.createTypeLiteralNode([...fields.members, ...added])
}

function mergeIntersectionParts(
  parts: readonly ts.TypeNode[],
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
  depth: number,
): ts.TypeLiteralNode | null {
  const allMembers: ts.TypeElement[] = []
  for (const part of parts) {
    const resolved = unwrapModelFields(part, sourceFile, resolveCtx, depth + 1)
    if (resolved) {
      allMembers.push(...resolved.members)
      continue
    }
    // Fall back to known @supatype/types intersection mixins (Timestamps, SoftDelete, Publishable)
    if (ts.isTypeReferenceNode(part) && ts.isIdentifier(part.typeName)) {
      const typeName = applyImportRename(part.typeName.text, sourceFile, resolveCtx.renameMap)
      const mixinSource = KNOWN_MIXIN_SOURCES[typeName]
      if (mixinSource) {
        allMembers.push(...synthesizeTypeLiteralMembers(mixinSource))
        continue
      }
    }
    // Unresolvable parts are skipped, the model still extracts with whatever fields were found
  }
  if (allMembers.length === 0) return null
  return ts.factory.createTypeLiteralNode(allMembers)
}

function unwrapModelFields(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
  depth = 0,
): ts.TypeLiteralNode | null {
  if (depth > 16) return null
  if (ts.isTypeLiteralNode(typeNode)) return typeNode

  // Handle intersection types: `{ …fields } & Timestamps`, `{ …fields } & SoftDelete`, etc.
  if (ts.isIntersectionTypeNode(typeNode)) {
    return mergeIntersectionParts(typeNode.types, sourceFile, resolveCtx, depth)
  }

  if (needsChecker(typeNode)) {
    const resolved = resolveTypeNode(typeNode, sourceFile, resolveCtx)
    if (ts.isTypeLiteralNode(resolved)) return resolved
    return unwrapModelFields(resolved, sourceFile, resolveCtx, depth + 1)
  }

  if (!ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) return null

  const typeName = applyImportRename(typeNode.typeName.text, sourceFile, resolveCtx.renameMap)

  // Composite helpers in @supatype/types wrap the concrete field object.
  if (
    typeName === "WithTimestamps" ||
    typeName === "WithSoftDelete" ||
    typeName === "WithPublishable"
  ) {
    const inner = typeNode.typeArguments?.[0]
    if (!inner) return null
    const fields = unwrapModelFields(inner, sourceFile, resolveCtx, depth + 1)
    // `WithTimestamps` and `WithSoftDelete` become model options, which the engine turns into
    // columns. Publishing has no such option, so `WithPublishable` adds its column as a field, the
    // same one `{ ... } & Publishable` adds. Unwrapping it to the inner fields alone dropped
    // `published_at`, so the two spellings of one type built different tables.
    return typeName === "WithPublishable" && fields ? withMixinFields(fields, "Publishable") : fields
  }

  const expanded = tryResolveTypeReference(typeNode, sourceFile, resolveCtx)
  if (expanded) {
    if (ts.isTypeLiteralNode(expanded)) return expanded
    return unwrapModelFields(expanded, sourceFile, resolveCtx, depth + 1)
  }

  return null
}

/** Parse `Default<T, V>` second type argument into a JSON-serializable literal. */
function parseDefaultLiteral(
  node: ts.Node,
  sourceFile: ts.SourceFile,
): string | number | boolean | null | undefined {
  if (ts.isLiteralTypeNode(node)) {
    const lit = node.literal
    if (ts.isStringLiteral(lit) || ts.isNoSubstitutionTemplateLiteral(lit)) return lit.text
    if (ts.isNumericLiteral(lit)) return Number(lit.text)
    if (lit.kind === ts.SyntaxKind.TrueKeyword) return true
    if (lit.kind === ts.SyntaxKind.FalseKeyword) return false
    if (lit.kind === ts.SyntaxKind.NullKeyword) return null
    if (ts.isPrefixUnaryExpression(lit) && lit.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(lit.operand)) {
      return -Number(lit.operand.text)
    }
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false
  if (node.kind === ts.SyntaxKind.NullKeyword) return null
  return undefined
}

/** Which {@link DeclaredBounds} key each length/item modifier fills. */
const BOUND_KEY_BY_MODIFIER = {
  MaxLength: "maxLength",
  MinLength: "minLength",
  MaxItems: "maxItems",
  MinItems: "minItems",
} as const satisfies Record<string, keyof DeclaredBounds>

/**
 * A `Between` bound: a number for a numeric column, an ISO-8601 string for a temporal one.
 *
 * Which of the two is legal is decided from the field's kind in `compileBounds`, not here, because
 * the kind is not known until the wrappers are off.
 */
function parseRangeBound(
  node: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): number | string | undefined {
  const asNumber = parseNumericTypeArg(node, sourceFile)
  if (asNumber !== undefined) return asNumber
  return literalStringType(node) ?? undefined
}

/**
 * Whether a `JSON<T>` field holds an array, which is what decides between item bounds and none.
 *
 * Answered from the declared type argument rather than guessed downstream: the engine sees only
 * `JSONB` and cannot tell `JSON<Item[]>` from `JSON<{ a: string }>`, so `jsonb_array_length` would
 * be a coin flip that raises at insert time when it loses.
 */
function jsonTypeArgIsArray(node: ts.TypeNode, sourceFile: ts.SourceFile): boolean {
  if (!ts.isTypeReferenceNode(node)) return false
  const arg = node.typeArguments?.[0]
  if (!arg) return false
  return isArrayLikeTypeNode(arg, sourceFile)
}

function isArrayLikeTypeNode(node: ts.TypeNode, sourceFile: ts.SourceFile): boolean {
  if (ts.isArrayTypeNode(node)) return true
  // `readonly Item[]`
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword) {
    return isArrayLikeTypeNode(node.type, sourceFile)
  }
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) {
    return node.typeName.text === "Array" || node.typeName.text === "ReadonlyArray"
  }
  return false
}

/**
 * `fields` with `gen_random_uuid()` on each uuid primary key that declares no default of its own,
 * except an auth user id `createRule` makes the caller's: a random uuid would name no user, and the
 * engine defaults that column to the caller instead. A default the schema writes is never touched.
 */
function withUuidKeyDefaults(fields: Record<string, FieldAstV2>, createRule: unknown): Record<string, FieldAstV2> {
  const callerOwned = callerOwnedIds(createRule, fields)
  const entries = Object.entries(fields).map(([name, field]) => {
    const randomKey =
      field.kind === "uuid" && field["primaryKey"] === true && field["default"] === undefined && !callerOwned.has(name)
    return [name, randomKey ? { ...field, default: { kind: "genRandomUuid" } } : field] as const
  })
  return Object.fromEntries(entries)
}

function parseFieldType(
  fieldName: string,
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  blockAliases: Map<string, BlockDefinitionAst>,
  bucketAliases: Map<string, string>,
  bucketsById: Map<string, ExtractedStorageBucketAst>,
  context: FieldParseContext = {},
  resolveCtx: ResolveContext,
): FieldAstV2 {
  const flags = {
    required: true,
    unique: false,
    index: false,
    primaryKey: false,
    naturalKey: false,
    serverGenerated: false,
    relationCardinality: undefined as "one" | "many" | undefined,
    relationTarget: undefined as string | undefined,
    editorReadOnly: false,
    computedFromSources: undefined as string[] | undefined,
    computedFromTemplate: undefined as string | undefined,
    fieldDefault: undefined as string | number | boolean | null | undefined,
    localized: false,
    notLocalized: false,
    searchable: false,
    /** `Immutable<>`: the column never changes after the row is created. */
    immutable: false,
    bounds: {} as DeclaredBounds,
    /** `Identity<>` / `AutoIncrement<>`: the mode, and whether the integer came as `number` or `bigint`. */
    identity: undefined as IdentityAst | undefined,
    identityKeyword: undefined as "integer" | "bigInt" | undefined,
    /** `AutoIncrement<>`: an identity by default that a live serial column satisfies. */
    autoIncrement: false,
    /** `Generated<T, expr>`. */
    generated: undefined as string | undefined,
  }

  const resolving = new Set<string>()
  let current = typeNode
  while (ts.isTypeReferenceNode(current) && ts.isIdentifier(current.typeName)) {
    const typeName = applyImportRename(current.typeName.text, sourceFile, resolveCtx.renameMap)
    switch (typeName) {
      case "Optional":
        flags.required = false
        current = current.typeArguments?.[0] ?? current
        continue
      case "Unique":
        flags.unique = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "Indexed":
        flags.index = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "ServerDefault":
        flags.serverGenerated = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "Identity":
      case "AutoIncrement": {
        // `AutoIncrement<T>` is `Identity<T, "by-default">`, and says so to the engine, which then
        // leaves a serial column made when it compiled to one (identity-contract). Either defaults
        // to `number`.
        const mode = typeName === "Identity" ? literalStringType(current.typeArguments?.[1]) : "by-default"
        if (typeName === "Identity" && current.typeArguments?.[1] !== undefined && mode === null) {
          throw new Error(`Field "${fieldName}": an identity is "always" or "by-default".`)
        }
        flags.identity = identityAst(mode ?? "always", fieldName)
        flags.autoIncrement = typeName === "AutoIncrement"
        const inner = current.typeArguments?.[0]
        if (inner === undefined || inner.kind === ts.SyntaxKind.NumberKeyword) {
          flags.identityKeyword = "integer"
          break
        }
        if (inner.kind === ts.SyntaxKind.BigIntKeyword) {
          flags.identityKeyword = "bigInt"
          break
        }
        current = inner
        continue
      }
      case "Generated": {
        const expression = literalStringType(current.typeArguments?.[1])
        if (expression === null || expression.trim() === "") {
          throw new Error(
            `Field "${fieldName}": Generated<T, expression> takes the column's SQL expression as a string literal, such as Generated<string, "lower(name)">.`,
          )
        }
        flags.generated = expression
        current = current.typeArguments?.[0] ?? current
        continue
      }
      case "PrimaryKey":
      case "NaturalKey":
        flags.primaryKey = true
        flags.required = true
        flags.unique = true
        if (typeName === "NaturalKey") flags.naturalKey = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "Default": {
        const valueArg = current.typeArguments?.[1]
        if (valueArg !== undefined) {
          const literal = parseDefaultLiteral(valueArg, sourceFile)
          if (literal !== undefined) {
            flags.fieldDefault = literal
          }
        }
        // Unwrap to T so `Default<boolean, true>` resolves as boolean, not text.
        current = current.typeArguments?.[0] ?? current
        continue
      }
      case "Searchable":
        // Used to unwrap and drop the declaration on the floor, so a schema saying a column was
        // searchable compiled, pushed, and produced a Studio list view with no search box: the
        // engine was never told, so the admin config carried no `searchFields` for Studio to read.
        flags.searchable = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "EditorReadOnly":
        flags.editorReadOnly = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "Immutable":
        flags.immutable = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "Computed":
        flags.editorReadOnly = true
        flags.serverGenerated = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "ComputedFrom": {
        const valueArg = current.typeArguments?.[0]
        const sourcesArg = current.typeArguments?.[1]
        const parsed = parseComputedFromSecondArg(sourcesArg, sourceFile)
        if (parsed) {
          flags.computedFromSources = parsed.sources
          flags.computedFromTemplate = parsed.template
        } else {
          flags.computedFromSources = ["title"]
        }
        current = valueArg ?? current
        continue
      }
      case "MaxLength":
      case "MinLength":
      case "MaxItems":
      case "MinItems": {
        const amount = parseNumericTypeArg(current.typeArguments?.[1], sourceFile)
        if (amount !== undefined) {
          flags.bounds[BOUND_KEY_BY_MODIFIER[typeName]] = amount
        }
        current = current.typeArguments?.[0] ?? current
        continue
      }
      case "Between": {
        const min = parseRangeBound(current.typeArguments?.[1], sourceFile)
        const max = parseRangeBound(current.typeArguments?.[2], sourceFile)
        if (min !== undefined) flags.bounds.min = min
        if (max !== undefined) flags.bounds.max = max
        current = current.typeArguments?.[0] ?? current
        continue
      }
      case "Localized":
        flags.localized = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "NotLocalized":
        flags.notLocalized = true
        current = current.typeArguments?.[0] ?? current
        continue
      case "RelatedTo": {
        flags.relationCardinality = "one"
        flags.relationTarget = relationTargetFromTypeArg(current.typeArguments?.[0], sourceFile)
        const relOpts = parseRelationOptions(current.typeArguments?.[1], sourceFile)
        return belongsToField(fieldName, flags.relationTarget, relOpts, flags)
      }
      case "HasOne": {
        flags.relationCardinality = "one"
        flags.relationTarget = relationTargetFromTypeArg(current.typeArguments?.[0], sourceFile)
        const relOpts = parseRelationOptions(current.typeArguments?.[1], sourceFile)
        refuseOwnerOnly(relOpts, flags.immutable, context.modelName, fieldName, "HasOne")
        return emitField({
          kind: "relation",
          kernel: {
            cardinality: "hasOne",
            target: flags.relationTarget,
            ...relationOptionsKernel(relOpts),
          },
          db: {},
          platform: flags.editorReadOnly ? { readOnly: true } : {},
        })
      }
      case "HasMany": {
        flags.relationCardinality = "many"
        flags.relationTarget = relationTargetFromTypeArg(current.typeArguments?.[0], sourceFile)
        const relOpts = parseRelationOptions(current.typeArguments?.[1], sourceFile)
        refuseOwnerOnly(relOpts, flags.immutable, context.modelName, fieldName, "HasMany")
        return emitField({
          kind: "relation",
          kernel: {
            cardinality: "hasMany",
            target: flags.relationTarget,
            ...relationOptionsKernel(relOpts),
          },
          db: {},
          platform: flags.editorReadOnly ? { readOnly: true } : {},
        })
      }
      case "ManyToMany": {
        flags.relationCardinality = "many"
        flags.relationTarget = relationTargetFromTypeArg(current.typeArguments?.[0], sourceFile)
        const relOpts = parseRelationOptions(current.typeArguments?.[1], sourceFile)
        refuseOwnerOnly(relOpts, flags.immutable, context.modelName, fieldName, "ManyToMany")
        return emitField({
          kind: "relation",
          kernel: {
            cardinality: "manyToMany",
            target: flags.relationTarget,
            ...relationOptionsKernel(relOpts),
          },
          db: {},
          platform: flags.editorReadOnly ? { readOnly: true } : {},
        })
      }
      default: {
        const resolved = tryResolveTypeReference(current, sourceFile, resolveCtx, { fieldName, resolving })
        if (resolved) {
          current = resolved
          continue
        }
        break
      }
    }
    break
  }

  const scalarBase =
    flags.identityKeyword !== undefined
      ? scalar(flags.identityKeyword)
      : parseScalarType(
          current,
          sourceFile,
          blockAliases,
          bucketAliases,
          bucketsById,
          context,
          resolveCtx,
          fieldName,
          resolving,
        )

  let parsed: ParsedField = {
    kind: scalarBase.kind,
    kernel: {
      ...scalarBase.kernel,
      required: flags.required,
      ...(flags.primaryKey && { primaryKey: true }),
      ...(flags.naturalKey && { naturalKey: true }),
    },
    db: {
      ...scalarBase.db,
      unique: flags.unique,
      index: flags.index,
      ...(flags.immutable && { immutable: true as const }),
    },
    platform: {
      ...scalarBase.platform,
      ...(flags.editorReadOnly && { readOnly: true }),
      ...(flags.searchable && { searchable: true }),
    },
  }

  parsed = withGeneration(fieldName, parsed, flags.identity, flags.generated)
  if (flags.immutable) refuseImmutableGenerated(parsed, context.modelName, fieldName)
  if (flags.autoIncrement) parsed = { ...parsed, kernel: { ...parsed.kernel, autoIncrement: true } }

  if (fieldName === "id" && parsed.kind === "uuid" && flags.primaryKey === false) {
    parsed = {
      ...parsed,
      kernel: { ...parsed.kernel, primaryKey: true, required: true },
      db: { ...parsed.db, unique: true },
    }
  }

  if (flags.fieldDefault !== undefined) {
    if (parsed.kernel.default !== undefined) {
      throw new Error(
        `Field "${fieldName}": use either Default<…> or an inline type default (e.g. RichText<"…">), not both.`,
      )
    }
    parsed = {
      ...parsed,
      kernel: { ...parsed.kernel, default: { kind: "value", value: flags.fieldDefault } },
    }
  }

  // A uuid key's default waits for the model's access rule: withUuidKeyDefaults decides it.
  if (parsed.kernel.primaryKey === true && (parsed.kind === "serial" || parsed.kind === "bigSerial")) {
    flags.serverGenerated = true
  }

  if (flags.serverGenerated === true) {
    parsed = { ...parsed, db: { ...parsed.db, serverGenerated: true } }
  }

  const auditTs =
    fieldName === "created_at" ||
    fieldName === "updated_at" ||
    fieldName === "createdAt" ||
    fieldName === "updatedAt"
  if (auditTs) {
    parsed = { ...parsed, db: { ...parsed.db, serverGenerated: true } }
    if (
      (parsed.kind === "datetime" || parsed.kind === "date") &&
      parsed.kernel.default === undefined
    ) {
      parsed = { ...parsed, kernel: { ...parsed.kernel, default: { kind: "now" } } }
    }
  }

  if (
    flags.serverGenerated &&
    (parsed.kind === "datetime" || parsed.kind === "date") &&
    parsed.kernel.default === undefined
  ) {
    parsed = { ...parsed, kernel: { ...parsed.kernel, default: { kind: "now" } } }
  }

  const hasCfTemplate = flags.computedFromTemplate !== undefined
  const hasCfSources = Boolean(flags.computedFromSources && flags.computedFromSources.length > 0)
  if (parsed.kind === "text" && (hasCfTemplate || hasCfSources)) {
    const kernel: ParsedField["kernel"] = { ...parsed.kernel }
    if (hasCfSources && flags.computedFromSources) {
      kernel.sources = flags.computedFromSources
    }
    if (hasCfTemplate && flags.computedFromTemplate !== undefined) {
      kernel.template = flags.computedFromTemplate
    }
    parsed = { ...parsed, kernel }
  }

  // Bounds compile here, not in the modifier cases above: `MaxLength<string[], 10>` is only knowably
  // an item count once the wrappers are off and the kind is `array`. Compiling early is what made
  // every bound `char_length`, which does not exist for an array and fails `CREATE TABLE`.
  const jsonIsArray = parsed.kind === "json" && jsonTypeArgIsArray(current, sourceFile)
  if (jsonIsArray) {
    parsed = { ...parsed, kernel: { ...parsed.kernel, jsonArray: true } }
  }
  // `JSON<T>` keeps its `T` in the generated row. Kinds that set their own shape (`Duration`,
  // `Code`, `Currency`) are JSON too and already carry `tsType`; theirs stands.
  const jsonType =
    parsed.kind === "json" && parsed.kernel.tsType === undefined
      ? jsonTypeArgText(current, resolveCtx)
      : undefined
  if (jsonType !== undefined) {
    parsed = { ...parsed, kernel: { ...parsed.kernel, tsType: jsonType } }
  }

  if (Object.keys(flags.bounds).length > 0) {
    const compiled = compileBounds(fieldName, parsed.kind, flags.bounds, { jsonIsArray })
    parsed = {
      ...parsed,
      kernel: {
        ...parsed.kernel,
        ...(compiled.check !== undefined && {
          check: mergeCheckConstraint(parsed.kernel.check, compiled.check),
        }),
        ...(compiled.validation !== undefined && { validation: compiled.validation }),
      },
    }
  }

  return emitField(finalizeParsedField(markOptOut(parsed, flags, context), flags, context))
}

/**
 * A block's fields are localised after they are emitted, by the pass that walks the whole union, so a
 * `NotLocalized<>` has to travel with the field: the emitted form no longer says what was written.
 */
function markOptOut(parsed: ParsedField, flags: { notLocalized: boolean }, context: FieldParseContext): ParsedField {
  if (!flags.notLocalized || context.inBlock !== true) return parsed
  return { ...parsed, kernel: { ...parsed.kernel, notLocalized: true } }
}

/**
 * The field with how the database fills it (identity-contract): the alias forms (`Identity<>`,
 * `AutoIncrement<>`, `Generated<>`) and the options form arrive here as one. An identity column is an
 * integer and NOT NULL; neither kind takes a default; both may be left out of an insert.
 */
function withGeneration(
  fieldName: string,
  parsed: ParsedField,
  aliasIdentity: IdentityAst | undefined,
  aliasGenerated: string | undefined,
): ParsedField {
  const identity = aliasIdentity ?? parsed.kernel.identity
  const generated =
    aliasGenerated !== undefined ? { expression: aliasGenerated, stored: true as const } : parsed.kernel.generated
  if (identity === undefined && generated === undefined) return parsed
  if (identity !== undefined && generated !== undefined) {
    throw new Error(`Field "${fieldName}": a column is an identity column or a generated one, not both.`)
  }
  if (identity !== undefined && !["integer", "smallInt", "bigInt"].includes(parsed.kind)) {
    throw new Error(
      `Field "${fieldName}": only an integer field (Int, SmallInt or BigInt) can be an identity column.`,
    )
  }
  if (parsed.kernel.default !== undefined) {
    throw new Error(`Field "${fieldName}": an identity or generated column cannot also have a default.`)
  }
  return {
    ...parsed,
    kernel: {
      ...parsed.kernel,
      ...(identity !== undefined && { identity, required: true }),
      ...(generated !== undefined && { generated }),
    },
    db: { ...parsed.db, serverGenerated: true },
  }
}

function finalizeParsedField(
  parsed: ParsedField,
  flags: { localized: boolean; notLocalized: boolean },
  context: FieldParseContext,
): ParsedField {
  let localized = flags.localized

  if (
    !localized &&
    !flags.notLocalized &&
    context.autoLocalize &&
    shouldAutoLocalizeFieldKind(parsed.kind) &&
    // The database computes it from the row: one value, not one per locale.
    parsed.kernel.generated === undefined &&
    parsed.kernel.identity === undefined
  ) {
    localized = true
  }

  const holdsBlocks = parsed.kind === "blocks" || parsed.kind === "richText"
  if (holdsBlocks && parsed.kernel.blocks && context.autoLocalize && !localized) {
    return {
      ...parsed,
      kernel: { ...parsed.kernel, blocks: autoLocalizeBlocks(parsed.kernel.blocks, false) },
    }
  }

  if (localized) {
    return {
      ...parsed,
      kernel: { ...parsed.kernel, localized: true },
      db: { ...parsed.db, pgType: "JSONB" },
    }
  }
  return parsed
}

function shouldAutoLocalizeFieldKind(kind: unknown): boolean {
  return kind === "text" || kind === "richText"
}

/**
 * Localise the copy fields of a block union, through every level of nesting (D4). A block field that
 * turns localised is a document per language, so nothing inside it is localised again; a field that
 * is localised already (`Localized<Blocks<...>>`) is left whole for the same reason. Blocks of a
 * field that stays one value for every language are walked, and their copy fields become `{ en, de }`.
 *
 * `nested` says how the block's fields are written: a block read straight off a model's field holds
 * fields as the parser emitted them (db annotations), one read off a nested field holds the flat wire form.
 */
function autoLocalizeBlocks(blocks: BlockDefinitionAst[], nested: boolean): BlockDefinitionAst[] {
  return blocks.map((blockDef) => ({
    ...blockDef,
    fields: Object.fromEntries(
      Object.entries(blockDef.fields).map(([name, field]) => [name, localizeBlockField(field, nested)]),
    ),
  }))
}

function localizeBlockField(field: FieldAstV2, nested: boolean): FieldAstV2 {
  const localized = localizeFieldWire(field, nested)
  if (localized.localized === true || localized.blocks === undefined) return localized
  return { ...localized, blocks: autoLocalizeBlocks(localized.blocks, true) }
}

function localizeFieldWire(field: FieldAstV2, nested: boolean): FieldAstV2 {
  if (field.localized === true || field.notLocalized === true) return field
  if (!shouldAutoLocalizeFieldKind(field.kind)) return field
  if (nested) return { ...field, localized: true, pgType: "JSONB" }
  const annotations: FieldAnnotations = field.annotations ?? {}
  return {
    ...field,
    localized: true,
    annotations: {
      ...annotations,
      db: { ...annotations.db, pgType: "JSONB" },
    },
  }
}

function parseScalarType(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  blockAliases: Map<string, BlockDefinitionAst>,
  bucketAliases: Map<string, string>,
  bucketsById: Map<string, ExtractedStorageBucketAst>,
  context: FieldParseContext = {},
  resolveCtx: ResolveContext,
  fieldName = "?",
  resolving: Set<string> = new Set(),
): ParsedField {
  if (ts.isArrayTypeNode(typeNode)) {
    const element = parseScalarType(
      typeNode.elementType,
      sourceFile,
      blockAliases,
      bucketAliases,
      bucketsById,
      context,
      resolveCtx,
      fieldName,
      resolving,
    )
    return scalar("array", {
      db: { elementType: defaultPgTypeForKind(element.kind) },
    })
  }

  if (ts.isUnionTypeNode(typeNode)) {
    const strings = typeNode.types
      .filter(ts.isLiteralTypeNode)
      .map((lit) => lit.literal)
      .filter(ts.isStringLiteral)
    if (strings.length === typeNode.types.length) {
      return scalar("enum", { kernel: { values: strings.map((lit) => lit.text) } })
    }
    const nonNull = typeNode.types.find((t) => t.kind !== ts.SyntaxKind.NullKeyword)
    if (nonNull) {
      return parseScalarType(
        nonNull,
        sourceFile,
        blockAliases,
        bucketAliases,
        bucketsById,
        context,
        resolveCtx,
        fieldName,
        resolving,
      )
    }
  }

  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const resolved = tryResolveTypeReference(typeNode, sourceFile, resolveCtx, { fieldName, resolving })
    if (resolved) {
      return parseScalarType(
        resolved,
        sourceFile,
        blockAliases,
        bucketAliases,
        bucketsById,
        context,
        resolveCtx,
        fieldName,
        resolving,
      )
    }
  }

  if (ts.isTypeReferenceNode(typeNode)) {
    const ref = ts.isIdentifier(typeNode.typeName)
      ? applyImportRename(typeNode.typeName.text, sourceFile, resolveCtx.renameMap)
      : typeNode.typeName.getText(sourceFile)
    // A scalar field type's options, its last type argument: `Int<{ identity: "always" }>`.
    const options = (allow: { identity?: boolean } = {}) =>
      parseScalarFieldOptions(typeNode.typeArguments?.[0], fieldName, ref, allow.identity === true)
    switch (ref) {
      case "UUID":
        return scalar("uuid", { kernel: options() })
      // Marked, because the engine cannot tell an auth user id from any other UUID: a model keyed
      // by one is a user's own, which an owner relation may point at (O1).
      case "SupatypeAuthUserId": {
        const onDelete = parseAuthUserOnDelete(typeNode.typeArguments?.[0], fieldName, ref)
        return scalar("uuid", {
          db: { authUserId: true, ...(onDelete !== undefined && { authUserOnDelete: onDelete }) },
        })
      }
      // An auth user id the database stamps: `CreatedBy` on insert (and so never changes), `UpdatedBy`
      // on every write. The engine reads the stamp; the generated insert type leaves the column out.
      case "CreatedBy":
      case "UpdatedBy": {
        const onDelete = parseAuthUserOnDelete(typeNode.typeArguments?.[0], fieldName, ref)
        const created = ref === "CreatedBy"
        return scalar("uuid", {
          db: {
            authUserId: true,
            stamp: created ? "createdBy" : "updatedBy",
            ...(created && { immutable: true as const }),
            ...(onDelete !== undefined && { authUserOnDelete: onDelete }),
          },
        })
      }
      case "RichText": {
        const defaultArg = typeNode.typeArguments?.[0]
        if (!defaultArg) return scalar("richText")
        // `RichText<"Welcome">` is a default; `RichText<Hero | Quote>` and `RichText<Hero>` are blocks.
        if (!ts.isLiteralTypeNode(defaultArg)) {
          return scalar("richText", {
            kernel: {
              blocks: namingOwner("RichText", () =>
                parseBlocksTypeDefinitions(defaultArg, sourceFile, blockAliases, bucketAliases, bucketsById, context, resolveCtx),
              ),
            },
          })
        }
        const literal = parseDefaultLiteral(defaultArg, sourceFile)
        if (literal === undefined) {
          throw new Error(
            `RichText default must be a string literal (plain text or Lexical JSON string), not HTML.`,
          )
        }
        if (typeof literal !== "string") {
          throw new Error(
            `RichText<…> default must be a string literal (plain text or Lexical JSON string).`,
          )
        }
        return scalar("richText", {
          kernel: { default: { kind: "value", value: literal } },
        })
      }
      case "Slug": {
        const fromArg = typeNode.typeArguments?.[0]
        const fromLiteral = fromArg ? literalStringType(fromArg) : null
        return scalar("slug", { kernel: { from: fromLiteral ?? "title" } })
      }
      case "Email":
        return scalar("email", { kernel: options() })
      case "URL":
        return scalar("url", { kernel: options() })
      case "Markdown":
      case "PhoneNumber":
        return scalar("text", { kernel: options() })
      case "Color":
        return scalar("color", { kernel: options() })
      case "IPAddress":
        return scalar("ip", { kernel: options() })
      case "CIDR":
        return scalar("cidr", { kernel: options() })
      case "MacAddress":
        return scalar("macaddr", { kernel: options() })
      case "XML":
        return scalar("xml", { kernel: options() })
      case "TSQuery":
        return scalar("tsQuery", { kernel: options() })
      case "TSVector":
        return scalar("tsVector", { kernel: options() })
      case "Money":
        return scalar("money", { kernel: options() })
      case "Decimal": {
        // `Decimal<10, 2>` names a precision and a scale, and the engine renders `NUMERIC(p, s)`
        // from them: but nothing used to read the type arguments, so every Decimal became an
        // unbounded NUMERIC. Silently, which is the worst way to lose a constraint on a money column.
        const precision = parseNumericTypeArg(typeNode.typeArguments?.[0], sourceFile)
        const scale = parseNumericTypeArg(typeNode.typeArguments?.[1], sourceFile)
        return scalar("decimal", {
          kernel: {
            ...(precision !== undefined && { precision }),
            ...(scale !== undefined && { scale }),
          },
        })
      }
      case "DateOnly":
        return scalar("date", { kernel: options() })
      case "Date":
      case "DateTime":
      case "Timestamp":
        return scalar("datetime", { db: { pgType: "TIMESTAMP WITH TIME ZONE" }, kernel: options() })
      case "Int":
        return scalar("integer", { kernel: options({ identity: true }) })
      case "SmallInt":
        return scalar("smallInt", { kernel: options({ identity: true }) })
      case "BigInt":
        return scalar("bigInt", { kernel: options({ identity: true }) })
      case "Float":
        return scalar("float", { kernel: options() })
      case "Bytea":
        return scalar("bytes", { kernel: options() })
      case "JSON":
        return scalar("json")
      case "Button":
        return scalar("button", { db: { pgType: "JSONB" } })
      case "Duration":
        return scalar("json", {
          db: { pgType: "JSONB" },
          platform: { editor: "duration" },
          kernel: { tsType: "{ ms: number }" },
        })
      // `Code` and `Currency` each carry two values, so a scalar column would have to drop one:
      // JSONB keeps `lang` with its `source`, and an amount with the currency it is denominated in.
      // `tsType` is what stops the generated client row from flattening them to an opaque object.
      case "Code": {
        const lang = literalStringType(typeNode.typeArguments?.[0])
        return scalar("json", {
          db: { pgType: "JSONB" },
          // `editor` picks the Studio widget. Without it a code snippet and a money amount both get
          // the raw JSON editor, because the widget is otherwise chosen from the column kind alone
          // and both of these are JSONB.
          platform: { editor: "code" },
          kernel: { tsType: `{ lang: ${lang !== null ? JSON.stringify(lang) : "string"}; source: string }` },
        })
      }
      case "Currency": {
        const currencyCode = literalStringType(typeNode.typeArguments?.[0])
        return scalar("json", {
          db: { pgType: "JSONB" },
          platform: { editor: "currency" },
          kernel: {
            tsType: `{ amount: string; code: ${currencyCode !== null ? JSON.stringify(currencyCode) : "string"} }`,
          },
        })
      }
      case "GeoPoint":
      case "Geo":
        return scalar("geo", { kernel: { geoType: parseGeoShape(typeNode.typeArguments?.[0], fieldName, sourceFile), srid: 4326 } })
      case "Asset":
      case "FileAsset": {
        const bucket = resolveBucketName(typeNode.typeArguments?.[0], sourceFile, bucketAliases, "assets")
        const assetOpts = parseAssetFieldOptions(typeNode.typeArguments?.[1], sourceFile)
        return attachStorageFieldMeta(
          scalar("file", {
            // JSONB, not TEXT. The column holds { bucket, path }, this package's own
            // DEFAULT_DB_BY_KIND says JSONB, and the engine honours an explicit annotation, so
            // TEXT here was one code path from a text column with a JSON object written into it.
            db: { pgType: "JSONB" },
            kernel: { bucket, ...(assetOpts.localized && { localized: true }) },
          }),
          bucket,
          bucketsById,
        )
      }
      case "ImageAsset": {
        const bucket = resolveBucketName(typeNode.typeArguments?.[0], sourceFile, bucketAliases, "images")
        const assetOpts = parseAssetFieldOptions(typeNode.typeArguments?.[1], sourceFile)
        return attachStorageFieldMeta(
          scalar("image", {
            // JSONB, not TEXT. The column holds { bucket, path }, this package's own
            // DEFAULT_DB_BY_KIND says JSONB, and the engine honours an explicit annotation, so
            // TEXT here was one code path from a text column with a JSON object written into it.
            db: { pgType: "JSONB" },
            kernel: { bucket, ...(assetOpts.localized && { localized: true }) },
          }),
          bucket,
          bucketsById,
        )
      }
      case "Blocks":
        return scalar("blocks", {
          kernel: {
            index: true,
            blocks: namingOwner("Blocks", () =>
              parseBlocksTypeDefinitions(
                typeNode.typeArguments?.[0],
                sourceFile,
                blockAliases,
                bucketAliases,
                bucketsById,
                context,
                resolveCtx,
              ),
            ),
          },
        })
      case "Vector": {
        const dimensions = typeNode.typeArguments?.[0]?.getText(sourceFile)
        return scalar("vector", {
          kernel: { dimensions: Number(dimensions ?? "1536") },
        })
      }
      default:
        throw unknownTypeError(ref, fieldName)
    }
  }

  switch (typeNode.kind) {
    case ts.SyntaxKind.StringKeyword:
      return scalar("text")
    case ts.SyntaxKind.NumberKeyword:
      return scalar("float")
    case ts.SyntaxKind.BooleanKeyword:
      return scalar("boolean")
    default:
      noteJsonFallback(typeNode, sourceFile, context, fieldName)
      return scalar("json")
  }
}

/**
 * The one alias map every block is parsed against. An alias is parsed the first time anything asks
 * for it, so a block alias used inside another block (`Blocks<Cell>` in a `Row`) resolves whatever
 * order the files declare them in. Asking for an alias while it is still being parsed is a cycle,
 * and a cycle never ends (a block can nest three deep), so it is refused with the path it took.
 */
class BlockAliasMap extends Map<string, BlockDefinitionAst> {
  private readonly parsers = new Map<string, () => BlockDefinitionAst | null>()
  private readonly path: string[] = []

  declare(name: string, parse: () => BlockDefinitionAst | null): void {
    this.parsers.set(name, parse)
  }

  names(): IterableIterator<string> {
    return this.parsers.keys()
  }

  override get(name: string): BlockDefinitionAst | undefined {
    const parsed = super.get(name)
    const parse = this.parsers.get(name)
    if (parsed !== undefined || parse === undefined) return parsed
    const start = this.path.indexOf(name)
    if (start >= 0) {
      throw new Error(`Block "${name}" contains itself: ${[...this.path.slice(start), name].join(" -> ")}.`)
    }
    this.path.push(name)
    try {
      const block = parse()
      if (block !== null) this.set(name, block)
      return block ?? undefined
    } finally {
      this.path.pop()
    }
  }
}

function collectBlockAliases(
  sourceFiles: readonly ts.SourceFile[],
  bucketAliases: Map<string, string>,
  bucketsById: Map<string, ExtractedStorageBucketAst>,
  resolveCtx: ResolveContext,
): Map<string, BlockDefinitionAst> {
  const blocks = new BlockAliasMap()
  for (const sourceFile of sourceFiles) {
    for (const stmt of sourceFile.statements) {
      if (!ts.isTypeAliasDeclaration(stmt)) continue
      if (!ts.isTypeReferenceNode(stmt.type)) continue
      if (!ts.isIdentifier(stmt.type.typeName) || stmt.type.typeName.text !== "Block") continue
      const ref = stmt.type
      blocks.declare(stmt.name.text, () =>
        parseInlineBlockDefinition(ref, sourceFile, blocks, bucketAliases, bucketsById, {}, resolveCtx),
      )
    }
  }
  // Parse them all now: a bad alias fails the extraction here, not only where something uses it.
  for (const name of [...blocks.names()]) blocks.get(name)
  return blocks
}

function collectLocaleConfig(
  sourceFile: ts.SourceFile,
): { locales: string[]; defaultLocale: string } | undefined {
  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt)) continue
    if (!hasExportModifier(stmt)) continue
    if (!ts.isTypeReferenceNode(stmt.type)) continue
    if (stmt.type.typeName.getText(sourceFile) !== "LocaleConfig") continue
    const parsed = parseLocaleConfigTypeRef(stmt.type, sourceFile)
    if (parsed) return parsed
  }
  return undefined
}

function parseLocaleConfigTypeRef(
  typeRef: ts.TypeReferenceNode,
  sourceFile: ts.SourceFile,
): { locales: string[]; defaultLocale: string } | null {
  const [localesArg, defaultArg] = typeRef.typeArguments ?? []
  if (!localesArg || !defaultArg) return null

  const locales = parseStringLiteralTuple(localesArg, sourceFile)
  const defaultLocale = literalStringType(defaultArg)
  if (!locales || locales.length === 0 || !defaultLocale) return null
  if (!locales.includes(defaultLocale)) {
    throw new Error(
      `LocaleConfig defaultLocale "${defaultLocale}" must be one of: ${locales.join(", ")}`,
    )
  }
  return { locales, defaultLocale }
}

function parseStringLiteralTuple(node: ts.TypeNode, sourceFile: ts.SourceFile): string[] | null {
  if (!ts.isTupleTypeNode(node)) return null
  const out: string[] = []
  for (const el of node.elements) {
    const lit = literalStringType(el)
    if (!lit) return null
    out.push(lit)
  }
  return out
}

function collectBucketContext(
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
): {
  aliases: Map<string, string>
  bucketsById: Map<string, ExtractedStorageBucketAst>
} {
  const aliases = new Map<string, string>()
  const bucketsById = new Map<string, ExtractedStorageBucketAst>()

  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt)) continue
    if (!ts.isTypeReferenceNode(stmt.type)) continue
    if (!ts.isIdentifier(stmt.type.typeName) || stmt.type.typeName.text !== "Bucket") continue
    const [nameArg, configArg] = stmt.type.typeArguments ?? []
    if (!nameArg || !ts.isLiteralTypeNode(nameArg) || !ts.isStringLiteral(nameArg.literal)) continue
    const id = nameArg.literal.text
    aliases.set(stmt.name.text, id)

    const parsed =
      configArg && ts.isTypeLiteralNode(configArg)
        ? parseBucketTypeLiteral(configArg, sourceFile, id, resolveCtx)
        : {}

    const next = buildExtractedBucketAst(id, parsed)
    const existing = bucketsById.get(id)
    if (existing !== undefined && !bucketsEqual(existing, next)) {
      throw new Error(
        `Conflicting Bucket<> declarations for id "${id}". Use a single export per bucket id.`,
      )
    }
    bucketsById.set(id, next)
  }

  return { aliases, bucketsById }
}

function buildExtractedBucketAst(
  id: string,
  parsed: Partial<ParsedBucketLiteral>,
): ExtractedStorageBucketAst {
  // Visibility only when the schema names it: a push leaves an unnamed one as the live bucket has
  // it, and a filled-in `private` named it, undoing a runtime change on every push.
  const mode = parsed.accessMode
  const row: ExtractedStorageBucketAst = {
    id,
    ...(mode !== undefined && { public: mode === "public", accessMode: mode }),
    ...(parsed.allowedMimeTypes !== undefined && parsed.allowedMimeTypes.length > 0
      ? { allowedMimeTypes: parsed.allowedMimeTypes }
      : {}),
    ...(parsed.fileSizeLimit !== undefined ? { fileSizeLimit: parsed.fileSizeLimit } : {}),
    ...(parsed.access !== undefined &&
      Object.keys(parsed.access).length > 0 && { access: parsed.access }),
    ...(parsed.s3BucketPolicy !== undefined ? { s3BucketPolicy: parsed.s3BucketPolicy } : {}),
  }
  return row
}

interface ParsedBucketLiteral {
  accessMode?: "public" | "private" | "custom"
  allowedMimeTypes?: string[]
  fileSizeLimit?: number
  access?: Record<string, unknown>
  s3BucketPolicy?: string
}

function parseBucketTypeLiteral(
  lit: ts.TypeLiteralNode,
  sourceFile: ts.SourceFile,
  bucketId: string,
  resolveCtx: ResolveContext,
): Partial<ParsedBucketLiteral> {
  const out: Partial<ParsedBucketLiteral> = {}
  for (const member of lit.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    if (!key) continue

    if (key === "accessMode") {
      const mode = parseAccessModeLiteral(member.type, sourceFile)
      if (mode !== undefined) out.accessMode = mode
      continue
    }
    if (key === "maxSize") {
      const s = parseSizeStringLiteral(member.type, sourceFile)
      if (s !== undefined) {
        const bytes = parseDataSizeBytes(s)
        out.fileSizeLimit = bytes
      }
      continue
    }
    if (key === "accept") {
      const types = acceptList(member.type, sourceFile, bucketId)
      if (types.length > 0) out.allowedMimeTypes = acceptedMimeTypes(bucketId, types)
      continue
    }
    if (key === "access") {
      const acc = parsePartialBucketAccess(member.type, sourceFile, bucketId, resolveCtx)
      if (acc !== undefined && Object.keys(acc).length > 0) out.access = acc
      continue
    }
    if (key === "s3BucketPolicy") {
      const pol = parseJsonStringLiteral(member.type, sourceFile)
      if (pol !== undefined) out.s3BucketPolicy = bucketPolicy(bucketId, pol)
      continue
    }
  }
  return out
}

function parseAccessModeLiteral(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
): "public" | "private" | "custom" | undefined {
  const text = stripQuotes(typeNode.getText(sourceFile))
  if (text === "public" || text === "private" || text === "custom") return text
  return undefined
}

function parseSizeStringLiteral(typeNode: ts.TypeNode, sourceFile: ts.SourceFile): string | undefined {
  return literalStringType(typeNode) ?? (stripQuotes(typeNode.getText(sourceFile)) || undefined)
}

function parseJsonStringLiteral(typeNode: ts.TypeNode, sourceFile: ts.SourceFile): string | undefined {
  return parseSizeStringLiteral(typeNode, sourceFile)
}

/**
 * A MIME type a bucket can accept: `type/subtype` in RFC 6838's restricted names, or `type/*`. The
 * storage service's own rule (`packages/storage/src/bucket-rules.ts`), so a type it would refuse at
 * provisioning stops the schema here instead.
 */
export const BUCKET_MIME_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/(\*|[a-z0-9][a-z0-9!#$&^_.+-]{0,126})$/i

/**
 * A bucket's S3 policy, refused unless it is a JSON object. A push writes the bucket's row through
 * the engine, so the storage service, which refuses such a policy itself, answered 409 and never
 * saw it: the bad policy was stored and never applied.
 */
function bucketPolicy(bucketId: string, policy: string): string {
  if (policy.trim() === "" || parseJsonObject(policy).ok) return policy
  throw new Error(`Bucket "${bucketId}": s3BucketPolicy is not a JSON object. Write the policy as a JSON object in a string.`)
}

/** `types`, when each is a MIME type a bucket can accept; throws naming the first that is not. */
function acceptedMimeTypes(bucketId: string, types: string[]): string[] {
  const bad = types.find((type) => !BUCKET_MIME_TYPE.test(type))
  if (bad === undefined) return types
  throw new Error(
    `Bucket "${bucketId}": accept holds "${bad}", which is not a MIME type. ` +
      `Use "type/subtype" or "type/*", such as "image/png" or "image/*".`,
  )
}

/**
 * The MIME types a bucket's `accept` lists, an empty list meaning no limit. Any form but string
 * literals written in place is refused: it was read as no list at all, so the bucket took every type.
 */
function acceptList(typeNode: ts.TypeNode, sourceFile: ts.SourceFile, bucketId: string): string[] {
  const types = parseMimeAcceptList(typeNode)
  if (types !== null) return types
  throw new Error(
    `Bucket "${bucketId}": could not read its \`accept\` list from \`${typeNode.getText(sourceFile)}\`.\n` +
      `  accept lists MIME types as string literals in place, e.g. accept: ["image/png", "image/*"]`,
  )
}

/** The string literals a tuple or a union lists, or null when it is written any other way. */
function parseMimeAcceptList(typeNode: ts.TypeNode): string[] | null {
  if (ts.isTypeOperatorNode(typeNode) && typeNode.operator === ts.SyntaxKind.ReadonlyKeyword) {
    return parseMimeAcceptList(typeNode.type)
  }
  const members = ts.isTupleTypeNode(typeNode)
    ? typeNode.elements.map((el) => (ts.isNamedTupleMember(el) ? el.type : el))
    : ts.isUnionTypeNode(typeNode)
      ? [...typeNode.types]
      : null
  if (members === null) return null
  const values: string[] = []
  for (const node of members) {
    const value = literalStringType(node)
    if (!value) return null
    values.push(value)
  }
  return values
}

/** The operations a bucket's `access` may name, the same four a model's may. */
const BUCKET_RULE_KEYS: ReadonlySet<string> = new Set(["read", "create", "update", "delete"])

function parsePartialBucketAccess(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  bucketId: string,
  resolveCtx: ResolveContext,
): Record<string, unknown> | undefined {
  // Same hazard as model access: silently dropping these rules publishes a
  // bucket with no read/write restrictions, so an alias must resolve and an
  // unresolvable annotation must fail rather than degrade to "no rules".
  const literal = resolveAccessLiteral(typeNode, sourceFile, resolveCtx)
  if (!literal) {
    throw new Error(
      `Bucket "${bucketId}": could not resolve its \`access\` rules from ` +
        `\`${typeNode.getText(sourceFile)}\`.\n` +
        `  access must be an object type, or a type alias for one, e.g.\n` +
        `    export type MediaAccess = { read: Public; create: Authenticated }\n` +
        `  Refusing to continue: an unresolved access block would leave this bucket unrestricted.`,
    )
  }
  const access: Record<string, unknown> = {}
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    // Refused rather than skipped. Skipping is how `update` went unenforced: the author wrote an
    // overwrite rule, the bucket got none, and nothing said so.
    if (key === null || !BUCKET_RULE_KEYS.has(key)) {
      const written = key ?? member.name.getText(sourceFile)
      throw new Error(
        `Bucket "${bucketId}": \`${written}\` is not a bucket rule. Use read, create, update or delete.`,
      )
    }
    const bucketRule = parseAccessRule(member.type, sourceFile, resolveCtx)
    assertAccessRuleIsRenderable(bucketRule, bucketId, key, "bucket")
    access[key] = bucketRule
  }
  return access
}

/** Each size unit `maxSize` reads, as a power of two. */
const SIZE_UNIT_EXPONENTS: Readonly<Record<string, number>> = { B: 0, KB: 10, MB: 20, GB: 30 }

/** The units `maxSize` reads, as a sentence names them: "B, KB, MB or GB". */
function sizeUnitList(): string {
  const units = Object.keys(SIZE_UNIT_EXPONENTS)
  return `${units.slice(0, -1).join(", ")} or ${units.at(-1) ?? ""}`
}

/**
 * Parse human-readable size from schema types, e.g. `50MB`. A number and a unit it does not read,
 * or a size past the most bytes a number holds exactly, are each named as what they are: both used
 * to say only "Invalid maxSize literal" (local test round 3b).
 */
function parseDataSizeBytes(lit: string): number {
  const m = lit.trim().match(/^(\d+(?:\.\d+)?)\s*([A-Za-z]+)$/)
  if (!m?.[1] || !m[2]) throw new Error(`Invalid maxSize literal: "${lit}". Use forms like "50MB", "100KB".`)
  const exp = SIZE_UNIT_EXPONENTS[m[2].toUpperCase()]
  if (exp === undefined) {
    throw new Error(`Invalid maxSize "${lit}": "${m[2]}" is not a size unit here: use ${sizeUnitList()}.`)
  }
  const bytes = Math.round(Number(m[1]) * Math.pow(2, exp))
  if (!Number.isSafeInteger(bytes)) {
    const largest = `${Math.floor(Number.MAX_SAFE_INTEGER / Math.pow(2, 30))}GB`
    throw new Error(`maxSize "${lit}" is too big: the largest is ${largest} (${Number.MAX_SAFE_INTEGER} bytes).`)
  }
  return bytes
}

function stripQuotes(s: string): string {
  return s.replace(/^['"]|['"]$/g, "")
}

function bucketsEqual(a: ExtractedStorageBucketAst, b: ExtractedStorageBucketAst): boolean {
  return (
    a.public === b.public &&
    (a.accessMode ?? "private") === (b.accessMode ?? "private") &&
    JSON.stringify(a.access ?? null) === JSON.stringify(b.access ?? null) &&
    JSON.stringify(a.allowedMimeTypes ?? null) === JSON.stringify(b.allowedMimeTypes ?? null) &&
    (a.fileSizeLimit ?? null) === (b.fileSizeLimit ?? null) &&
    (a.s3BucketPolicy ?? null) === (b.s3BucketPolicy ?? null)
  )
}

function attachStorageFieldMeta(
  field: ParsedField,
  bucketId: string,
  bucketsById: Map<string, ExtractedStorageBucketAst>,
): ParsedField {
  const cfg = bucketsById.get(bucketId)
  if (cfg !== undefined) {
    // A bucket that names no mode reads as private, as the storage service treats one; only the
    // bucket entry leaves it out, so a push keeps the live bucket's visibility.
    return {
      ...field,
      kernel: { ...field.kernel, accessMode: cfg.accessMode ?? "private" },
    }
  }
  return field
}

function parseBlocksTypeDefinitions(
  blocksArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  blockAliases: Map<string, BlockDefinitionAst>,
  bucketAliases: Map<string, string>,
  bucketsById: Map<string, ExtractedStorageBucketAst>,
  context: FieldParseContext = {},
  resolveCtx: ResolveContext,
): BlockDefinitionAst[] {
  if (!blocksArg) return []
  return blockMembers(blocksArg, sourceFile, resolveCtx, new Set()).map(({ ref, name, file }) => {
    const block =
      name === "Block"
        ? parseInlineBlockDefinition(ref, file, blockAliases, bucketAliases, bucketsById, context, resolveCtx)
        : blockAliases.get(name)
    if (!block) throw new NotABlockError(name)
    return block
  })
}

/** A name in a `Blocks<...>` or `RichText<...>` that is not a block. `namingOwner` words it for the field that held it. */
class NotABlockError extends Error {
  constructor(readonly blockName: string) {
    super(`"${blockName}" is not a Block`)
  }
}

/** Runs `parse`, wording a name it finds that is no block for `owner`, the field type being read. */
function namingOwner<T>(owner: "Blocks" | "RichText", parse: () => T): T {
  try {
    return parse()
  } catch (error) {
    if (!(error instanceof NotABlockError)) throw error
    throw new Error(
      `${owner}<...> takes Block<...> types, or aliases of them; "${error.blockName}" is not a Block. ` +
        `Declare it as Block<"name", { ...fields }>.`,
    )
  }
}

type BlockMember = { ref: ts.TypeReferenceNode; name: string; file: ts.SourceFile }

/**
 * The block types a `Blocks<...>` argument names: `Block<...>` written in place, or an alias of one,
 * followed through aliases that name a union of them (`type PageBlock = HeroBlock | ProseBlock`).
 * Anything else is refused: it used to be dropped, so `Blocks<PageBlock>` declared no blocks at all
 * and Studio offered nothing to add.
 */
function blockMembers(
  node: ts.TypeNode,
  file: ts.SourceFile,
  resolveCtx: ResolveContext,
  seen: Set<string>,
): BlockMember[] {
  if (ts.isParenthesizedTypeNode(node)) return blockMembers(node.type, file, resolveCtx, seen)
  if (ts.isUnionTypeNode(node)) return node.types.flatMap((t) => blockMembers(t, file, resolveCtx, seen))
  if (!ts.isTypeReferenceNode(node) || !ts.isIdentifier(node.typeName)) throw new NotABlockError(node.getText(file))
  const name = node.typeName.text
  const alias = resolveCtx.aliasRegistry.get(name)
  if (name === "Block" || (alias !== undefined && referenceName(alias.body) === "Block")) {
    return [{ ref: node, name, file }]
  }
  if (alias === undefined || seen.has(name) || !namesBlocks(alias.body)) throw new NotABlockError(name)
  seen.add(name)
  return blockMembers(alias.body, alias.sourceFile, resolveCtx, seen)
}

/** The plain name a type reference uses, `HeroBlock` in `HeroBlock` or `Block` in `Block<...>`. */
function referenceName(node: ts.TypeNode): string | null {
  return ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) ? node.typeName.text : null
}

/** Whether an alias body can name blocks: a union, a reference, or either in parentheses. */
function namesBlocks(node: ts.TypeNode): boolean {
  return ts.isUnionTypeNode(node) || ts.isParenthesizedTypeNode(node) || referenceName(node) !== null
}

function isBlockPreviewKey(key: string | null): key is keyof BlockPreviewAst {
  return key === "title" || key === "subtitle" || key === "media"
}

/** `file:line` of `node`, for an error that names the schema's own text. */
function sourceLocation(node: ts.Node, sourceFile: ts.SourceFile): string {
  const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile))
  return `${sourceFile.fileName}:${line + 1}`
}

/**
 * The `preview` of a block's third argument: `{ title?, subtitle?, media? }`, each a string literal
 * naming one of the block's own fields. A key it does not know, or a name that is no field of the
 * block, is refused here, with the line, rather than dropped or left for the engine to refuse.
 */
function readBlockPreview(
  node: ts.TypeNode,
  block: { name: string; fields: Record<string, FieldAstV2>; sourceFile: ts.SourceFile },
): BlockPreviewAst {
  const at = sourceLocation(node, block.sourceFile)
  if (!ts.isTypeLiteralNode(node)) {
    throw new Error(`Block "${block.name}" (${at}): preview is \`{ title?, subtitle?, media? }\`.`)
  }
  const preview: BlockPreviewAst = {}
  for (const member of node.members) {
    const property = ts.isPropertySignature(member) ? member : null
    const key = property === null ? null : getPropertyName(property.name)
    const where = sourceLocation(member, block.sourceFile)
    if (!isBlockPreviewKey(key)) {
      throw new Error(`Block "${block.name}" (${where}): preview takes title, subtitle and media, not "${key ?? member.getText(block.sourceFile)}".`)
    }
    const field = literalStringType(property?.type)
    if (field === null || block.fields[field] === undefined) {
      throw new Error(`Block "${block.name}" (${where}): preview.${key} must name one of the block's fields (${Object.keys(block.fields).join(", ")}).`)
    }
    preview[key] = field
  }
  return preview
}

/** The third argument of `Block<>`: its `label`, `icon` and `preview`; any other key is ignored. */
function readBlockMeta(
  metaArg: ts.TypeNode | undefined,
  block: { name: string; fields: Record<string, FieldAstV2>; sourceFile: ts.SourceFile },
): { label?: string; icon?: string; preview?: BlockPreviewAst } {
  const meta: { label?: string; icon?: string; preview?: BlockPreviewAst } = {}
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return meta
  for (const m of metaArg.members) {
    if (!ts.isPropertySignature(m) || !m.type) continue
    const key = getPropertyName(m.name)
    if (key === "preview") {
      meta.preview = readBlockPreview(m.type, block)
      continue
    }
    const value = literalStringType(m.type)
    if (!value) continue
    if (key === "label") meta.label = value
    if (key === "icon") meta.icon = value
  }
  return meta
}

function parseInlineBlockDefinition(
  ref: ts.TypeReferenceNode,
  sourceFile: ts.SourceFile,
  blockAliases: Map<string, BlockDefinitionAst>,
  bucketAliases: Map<string, string>,
  bucketsById: Map<string, ExtractedStorageBucketAst>,
  context: FieldParseContext = {},
  resolveCtx: ResolveContext,
): BlockDefinitionAst | null {
  const [nameArg, fieldsArg, metaArg] = ref.typeArguments ?? []
  const name = literalStringType(nameArg)
  if (!name || !fieldsArg || !ts.isTypeLiteralNode(fieldsArg)) return null

  const fields: Record<string, FieldAstV2> = {}
  for (const member of fieldsArg.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const fieldName = getPropertyName(member.name)
    if (!fieldName) continue
    fields[fieldName] = parseFieldType(
      fieldName,
      member.type,
      sourceFile,
      blockAliases,
      bucketAliases,
      bucketsById,
      // Never localised here: the pass over the whole union does it, and only where D4 allows.
      { ...context, autoLocalize: false, inBlock: true },
      resolveCtx,
    )
  }

  const { label, icon, preview } = readBlockMeta(metaArg, { name, fields, sourceFile })

  return {
    name,
    ...(label !== undefined && { label }),
    ...(icon !== undefined && { icon }),
    ...(preview !== undefined && { preview }),
    // A block has no access rule of its own, so none of its uuid keys is the caller's.
    fields: withUuidKeyDefaults(fields, undefined),
  }
}

/** `"always"` / `"by-default"`, the TypeScript spelling, as the AST spells it (identity-contract). */
function identityAst(mode: string, fieldName: string): IdentityAst {
  if (mode === "always") return "always"
  if (mode === "by-default") return "byDefault"
  throw new Error(`Field "${fieldName}": an identity is "always" or "by-default", not "${mode}".`)
}

/**
 * A scalar field type's options object, `{ identity?, generated? }`, read from its syntax: the
 * root form `Identity<>` and `Generated<>` resolve to (identity-contract). `identity` only where the
 * type is an integer one.
 */
function parseScalarFieldOptions(
  node: ts.TypeNode | undefined,
  fieldName: string,
  typeName: string,
  allowIdentity: boolean,
): Pick<KernelFieldFacts, "identity" | "generated"> {
  if (node === undefined) return {}
  if (!ts.isTypeLiteralNode(node)) {
    throw new Error(
      `Field "${fieldName}": the options of ${typeName}<…> are an object type, such as { generated: "lower(name)" }.`,
    )
  }
  const out: Pick<KernelFieldFacts, "identity" | "generated"> = {}
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || !member.name || !member.type) continue
    const key = getPropertyName(member.name)
    const text = literalStringType(member.type)
    if (key === "identity") {
      if (!allowIdentity) {
        throw new Error(
          `Field "${fieldName}": only an integer field (Int, SmallInt or BigInt) can be an identity column, not ${typeName}.`,
        )
      }
      if (text === null) {
        throw new Error(`Field "${fieldName}": identity is "always" or "by-default".`)
      }
      out.identity = identityAst(text, fieldName)
    } else if (key === "generated") {
      if (text === null || text.trim() === "") {
        throw new Error(
          `Field "${fieldName}": generated is the column's SQL expression as a string literal, such as "lower(name)".`,
        )
      }
      out.generated = { expression: text, stored: true }
    } else {
      throw new Error(
        `Field "${fieldName}": ${typeName}<…> takes ${allowIdentity ? "identity and generated" : "generated"}, not ${key ?? "that option"}.`,
      )
    }
  }
  return out
}

const isAuthUserOnDelete = isOneOf(["cascade", "restrict", "setNull"] as const satisfies readonly AuthUserOnDelete[])

/**
 * `SupatypeAuthUserId<{ onDelete }>`: what deleting the user does to the row, when the field opts
 * in to a foreign key to `auth.users`. `onDelete` is the only option an auth user id takes.
 */
function parseAuthUserOnDelete(
  node: ts.TypeNode | undefined,
  fieldName: string,
  typeName: string,
): AuthUserOnDelete | undefined {
  if (node === undefined) return undefined
  if (!ts.isTypeLiteralNode(node)) {
    throw new Error(
      `Field "${fieldName}": the options of ${typeName}<…> are an object type, such as { onDelete: "cascade" }.`,
    )
  }
  let onDelete: AuthUserOnDelete | undefined
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || !member.name || !member.type) continue
    const key = getPropertyName(member.name)
    if (key !== "onDelete") {
      throw new Error(`Field "${fieldName}": ${typeName}<…> takes onDelete, not ${key ?? "that option"}.`)
    }
    const action = literalStringType(member.type)
    if (!isAuthUserOnDelete(action)) {
      throw new Error(`Field "${fieldName}": onDelete is "cascade", "restrict" or "setNull".`)
    }
    onDelete = action
  }
  return onDelete
}

function literalStringType(typeNode: ts.TypeNode | undefined): string | null {
  if (!typeNode) return null
  if (ts.isLiteralTypeNode(typeNode) && ts.isStringLiteral(typeNode.literal)) return typeNode.literal.text
  return null
}

/** Field names referenced in `{name}` and `{truncate(name, n)}` (case-sensitive, same as model fields). */
function fieldNamesInComputedTemplate(template: string): string[] {
  const fields = new Set<string>()
  const reTrunc = /\{truncate\s*\(\s*([a-zA-Z_]\w*)\s*,\s*(\d+)\s*\)\}/gi
  let m: RegExpExecArray | null
  while ((m = reTrunc.exec(template)) !== null) {
    const ref = m[1]
    if (ref) fields.add(ref)
  }
  const reSimple = /\{([a-zA-Z_]\w*)\}/g
  while ((m = reSimple.exec(template)) !== null) {
    const ref = m[1]
    if (ref) fields.add(ref)
  }
  return [...fields]
}

function looksLikeComputedTemplateLiteral(lit: string): boolean {
  return /\{truncate\s*\(/i.test(lit) || /\{[a-zA-Z_]\w*\}/g.test(lit)
}

/** Resolves second type arg of `ComputedFrom<Value, Sources>`, tuple concat, single field, or template literal. */
function parseComputedFromSecondArg(
  sourcesArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): { sources: string[]; template?: string } | null {
  if (!sourcesArg) return null
  const single = literalStringType(sourcesArg)
  if (single) {
    if (looksLikeComputedTemplateLiteral(single)) {
      return { sources: fieldNamesInComputedTemplate(single), template: single }
    }
    return { sources: [single] }
  }

  const elemsFromTupleType = (tuple: ts.TupleTypeNode): ts.TypeNode[] | null => {
    const nodes: ts.TypeNode[] = []
    for (const el of tuple.elements) {
      if (ts.isNamedTupleMember(el)) {
        if (!el.type) return null
        nodes.push(el.type)
        continue
      }
      nodes.push(el as ts.TypeNode)
    }
    return nodes
  }

  const tupleElems = (): ts.TypeNode[] | null => {
    if (ts.isTupleTypeNode(sourcesArg)) return elemsFromTupleType(sourcesArg)
    if (ts.isTypeOperatorNode(sourcesArg) && sourcesArg.operator === ts.SyntaxKind.ReadonlyKeyword) {
      const inner = sourcesArg.type
      if (inner && ts.isTupleTypeNode(inner)) return elemsFromTupleType(inner)
    }
    return null
  }

  const elems = tupleElems()
  if (!elems || elems.length === 0) return null
  const keys: string[] = []
  for (const node of elems) {
    const k = literalStringType(node)
    if (!k) return null
    keys.push(k)
  }
  return { sources: keys }
}

function resolveBucketName(
  typeArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  bucketAliases: Map<string, string>,
  fallback: string,
): string {
  if (!typeArg) return fallback
  if (ts.isTypeReferenceNode(typeArg) && ts.isIdentifier(typeArg.typeName)) {
    return bucketAliases.get(typeArg.typeName.text) ?? typeArg.typeName.text
  }
  return literalStringType(typeArg) ?? (typeArg.getText(sourceFile).replace(/^['"]|['"]$/g, "") || fallback)
}

function isBooleanLiteralType(typeNode: ts.TypeNode, value: boolean): boolean {
  if (value) {
    if (typeNode.kind === ts.SyntaxKind.TrueKeyword) return true
    if (ts.isLiteralTypeNode(typeNode) && typeNode.literal.kind === ts.SyntaxKind.TrueKeyword) {
      return true
    }
    return false
  }
  if (typeNode.kind === ts.SyntaxKind.FalseKeyword) return true
  if (ts.isLiteralTypeNode(typeNode) && typeNode.literal.kind === ts.SyntaxKind.FalseKeyword) {
    return true
  }
  return false
}

function parseAssetFieldOptions(
  optionsArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): { localized: boolean } {
  if (!optionsArg || !ts.isTypeLiteralNode(optionsArg)) return { localized: false }
  for (const member of optionsArg.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    if (key === "localized" && isBooleanLiteralType(member.type, true)) {
      return { localized: true }
    }
  }
  return { localized: false }
}

/** What `versions` resolved to on a model, or absent when the model declares none. */
type ParsedVersions = { drafts: boolean; keep: number; include?: string[]; labels?: "semver" }

/** Versions kept per record when a model states no retention. Mirrors `model-versioning.ts`. */
const DEFAULT_VERSIONS_KEPT = 20

/**
 * `versions: true` or `versions: { drafts, keep }`, written out or through a type alias.
 *
 * A malformed member is ignored rather than fatal, matching every other key here: the declaration is
 * a *type*, so TypeScript has already refused anything `ModelVersionsOptions` does not allow, and
 * this parser's job is reading what compiled rather than validating it a second time. A value it
 * cannot resolve at all is refused: read as no `versions`, it made no draft tables and said nothing.
 */
function parseVersions(
  declared: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
  modelName: string,
): ParsedVersions | undefined {
  const typeNode = ts.isTypeReferenceNode(declared)
    ? (tryResolveTypeReference(declared, sourceFile, resolveCtx) ?? declared)
    : declared
  if (isBooleanLiteralType(typeNode, true)) {
    return { drafts: true, keep: DEFAULT_VERSIONS_KEPT }
  }
  if (isBooleanLiteralType(typeNode, false)) return undefined
  const literal = resolveAccessLiteral(typeNode, sourceFile, resolveCtx)
  if (!literal) {
    throw new Error(
      `Model "${modelName}": could not resolve \`versions\` from \`${ownerText(declared, sourceFile)}\`.\n` +
        "  versions must be `true`, or an object type such as `{ drafts: true; keep: 20 }`, written\n" +
        "  out or as a type alias declared in the schema's files.",
    )
  }
  return parsedVersionsMembers(literal, modelName)
}

/** The `drafts`, `keep`, `include` and `labels` members of a resolved `versions` object. */
function parsedVersionsMembers(literal: ts.TypeLiteralNode, modelName: string): ParsedVersions {
  const parsed: ParsedVersions = { drafts: true, keep: DEFAULT_VERSIONS_KEPT }
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    if (key === "drafts") {
      if (isBooleanLiteralType(member.type, false)) parsed.drafts = false
      if (isBooleanLiteralType(member.type, true)) parsed.drafts = true
    } else if (
      key === "keep" &&
      ts.isLiteralTypeNode(member.type) &&
      ts.isNumericLiteral(member.type.literal)
    ) {
      const keep = Number(member.type.literal.text)
      // A retention of zero would prune the draft being edited, so it reads as "unstated" rather
      // than as an instruction to keep nothing.
      if (Number.isFinite(keep) && keep >= 1) parsed.keep = Math.floor(keep)
    } else if (key === "include") {
      const include = parseVersionsInclude(member.type, modelName)
      if (include.length > 0) parsed.include = include
    } else if (key === "labels") {
      parsed.labels = parseVersionsLabels(member.type, modelName)
    }
  }
  return parsed
}

/** `include: ["fields", "detail"]`: the relation names as string literals, since a name that cannot be read cannot be snapshotted. */
function parseVersionsInclude(node: ts.TypeNode, modelName: string): string[] {
  const names = stringTuple(node)
  if (names === null) {
    throw new Error(`Model "${modelName}": \`versions.include\` could not be read. Write it as a tuple of relation names, such as ["fields", "detail"].`)
  }
  return names
}

/** `labels: "semver"`, the only labelling there is. */
function parseVersionsLabels(node: ts.TypeNode, modelName: string): "semver" {
  const labels = literalStringType(node)
  if (labels === "semver") return labels
  throw new Error(`Model "${modelName}": \`versions.labels\` is "semver", the only labelling there is, not ${labels === null ? "something that could not be read" : `"${labels}"`}.`)
}

/**
 * A model's options as one object type: written out, or a type alias for one (generic, or joined
 * with `&` to options written out). Every option is read off what this returns, so an alias the
 * extractor read as syntax lost them all: `versions`, `tableName` and `access` alike. Options it
 * cannot resolve are refused, since dropping them would push the model with none of them.
 */
function resolveModelOptions(
  optionsArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
  modelName: string,
): ts.TypeLiteralNode | undefined {
  if (!optionsArg) return undefined
  const literal = resolveAccessLiteral(optionsArg, sourceFile, resolveCtx)
  if (literal) return literal
  throw new Error(
    `Model "${modelName}": could not resolve its options from \`${ownerText(optionsArg, sourceFile)}\`.\n` +
      "  The second argument of Model<> must be an object type, or a type alias for one declared in\n" +
      "  the schema's files. Refusing to continue: unresolved options would push the model without\n" +
      "  its table name, access rules or versions.",
  )
}

/** A model's `membership` declaration, as the engine reads it from the model options. */
type ParsedMembership = NonNullable<ModelMeta<Record<string, unknown>>["membership"]>

interface MetaLiteral {
  tableName?: string
  label?: string
  labelPlural?: string
  membership?: ParsedMembership
  tenanted?: ParsedTenancy
  singleton?: boolean
  timestamps?: boolean
  softDelete?: boolean
  autoLocalize?: boolean
  versions?: ParsedVersions
  searchable?: string[]
}

/** A name rendered into SQL as an identifier, so anything else must be refused before it gets there. */
function isSqlIdentifier(text: string): boolean {
  return IDENTIFIER.test(text)
}

/** A type argument left out, or given as `never`, which is the type's own spelling of "not given". */
function isOmitted(node: ts.TypeNode | undefined): node is undefined {
  return node === undefined || node.kind === ts.SyntaxKind.NeverKeyword
}

/** A role name is compared as text and rendered into SQL, so it may not hold a quote character. */
function assertRoleNameHasNoQuote(role: string, where: string): string {
  if (/['"]/.test(role)) {
    throw new Error(
      `The role name "${role}" in ${where} contains a quote character. Role names used by ` +
        "Supatype access rules may not contain ' or \"; rename the role.",
    )
  }
  return role
}

/** A non-empty role name written as a string literal, from `membership.roles` or `MemberOf<>`'s minimum role. */
function parseRoleName(node: ts.TypeNode, where: string, what: string): string {
  const role = literalStringType(node)
  if (role === null || role === "") {
    throw new Error(`${where} needs the ${what} as a non-empty string literal.`)
  }
  return assertRoleNameHasNoQuote(role, where)
}

/** One `membership` column name, which is rendered as a SQL identifier, so it must be one. */
function membershipColumn(node: ts.TypeNode, key: string, model: string): string {
  const value = literalStringType(node)
  if (value === null || !isSqlIdentifier(value)) {
    throw new Error(`Model "${model}": \`membership.${key}\` must be a column name as a string literal.`)
  }
  return value
}

/** `roles: ["member", "writer", "admin"]`, lowest rank first: non-empty, no repeats. */
function membershipRoles(node: ts.TypeNode, model: string): string[] {
  if (!ts.isTupleTypeNode(node)) {
    throw new Error(
      `Model "${model}": \`membership.roles\` must be a tuple of role names, lowest rank first, ` +
        `as in \`roles: ["member", "admin"]\`.`,
    )
  }
  const roles = node.elements.map((element) =>
    parseRoleName(element, `Model "${model}": \`membership.roles\``, "role name"),
  )
  if (roles.length === 0) {
    throw new Error(`Model "${model}": \`membership.roles\` needs at least one role.`)
  }
  if (new Set(roles).size !== roles.length) {
    throw new Error(`Model "${model}": \`membership.roles\` lists a role more than once.`)
  }
  return roles
}

/** The type written for one key of a `membership` block, or undefined when the key is absent. */
function membershipEntry(node: ts.TypeLiteralNode, key: string): ts.TypeNode | undefined {
  for (const member of node.members) {
    if (ts.isPropertySignature(member) && member.type && getPropertyName(member.name) === key) return member.type
  }
  return undefined
}

/**
 * Read a model's `membership` block. `user` and `group` are required; `role` and `roles` come
 * together, because a role column with no ranking cannot be compared and a ranking with no column
 * has nothing to rank.
 */
function parseMembership(node: ts.TypeNode, model: string): ParsedMembership {
  if (!ts.isTypeLiteralNode(node)) {
    throw new Error(
      `Model "${model}": \`membership\` must be an object, as in ` +
        `\`membership: { user: "user_id", group: "org_id" }\`.`,
    )
  }
  const user = membershipEntry(node, "user")
  const group = membershipEntry(node, "group")
  if (user === undefined) throw new Error(`Model "${model}": \`membership\` needs a \`user\` column.`)
  if (group === undefined) throw new Error(`Model "${model}": \`membership\` needs a \`group\` column.`)
  const members = { user: membershipColumn(user, "user", model), group: membershipColumn(group, "group", model) }

  const role = membershipEntry(node, "role")
  const roles = membershipEntry(node, "roles")
  if (role === undefined && roles === undefined) return members
  if (role === undefined || roles === undefined) {
    throw new Error(`Model "${model}": \`membership.role\` and \`membership.roles\` go together, give both or neither.`)
  }
  return { ...members, role: membershipColumn(role, "role", model), roles: membershipRoles(roles, model) }
}

/** A model's `tenanted` declaration, written out in full: the engine reads no shorthand. */
interface ParsedTenancy {
  column: string
  claim: string
}

/** The column `tenanted` adds, and the claim naming the caller's tenant, when a model names neither. */
const DEFAULT_TENANCY: ParsedTenancy = { column: "tenant", claim: "app_metadata.tenant" }

/** A column name the engine accepts for a tenant: lower case, as it would be written to the table. */
const TENANT_COLUMN = /^[a-z_][a-z0-9_]{0,62}$/

/** A dotted claim path, `app_metadata.tenant`: each segment an identifier, none empty. */
const CLAIM_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/

/** One string member of a `tenanted` object, checked against `pattern`, or `fallback` when absent. */
function tenancyEntry(
  node: ts.TypeLiteralNode,
  key: keyof ParsedTenancy,
  pattern: RegExp,
  model: string,
): string {
  const written = membershipEntry(node, key)
  if (written === undefined) return DEFAULT_TENANCY[key]
  const value = literalStringType(written)
  if (value === null || !pattern.test(value)) {
    const shape = key === "column" ? "a lower-case column name" : "a dotted claim path such as \"app_metadata.tenant\""
    throw new Error(`Model "${model}": \`tenanted.${key}\` must be ${shape}, as a string literal.`)
  }
  return value
}

/** Read a model's `tenanted`: `true`, or `{ column?, claim? }`, written out with the defaults. */
function parseTenancy(node: ts.TypeNode, model: string): ParsedTenancy {
  if (isBooleanLiteralType(node, true)) return { ...DEFAULT_TENANCY }
  if (!ts.isTypeLiteralNode(node)) {
    throw new Error(
      `Model "${model}": \`tenanted\` must be \`true\`, or an object such as ` +
        `\`{ column: "shop_id"; claim: "app_metadata.shop_id" }\`. Leave it out for a model that is not tenanted.`,
    )
  }
  return {
    column: tenancyEntry(node, "column", TENANT_COLUMN, model),
    claim: tenancyEntry(node, "claim", CLAIM_PATH, model),
  }
}

function parseMetaLiteral(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
  modelName: string,
): MetaLiteral {
  const result: MetaLiteral = {}

  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return result

  for (const member of metaArg.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    if (!key) continue

    if (key === "singleton" && isBooleanLiteralType(member.type, true)) {
      result.singleton = true
    } else if (key === "timestamps") {
      if (isBooleanLiteralType(member.type, true)) result.timestamps = true
      if (isBooleanLiteralType(member.type, false)) result.timestamps = false
    } else if (key === "softDelete") {
      if (isBooleanLiteralType(member.type, true)) result.softDelete = true
      if (isBooleanLiteralType(member.type, false)) result.softDelete = false
    } else if (key === "autoLocalize" && isBooleanLiteralType(member.type, true)) {
      result.autoLocalize = true
    } else if (key === "searchable" && ts.isTupleTypeNode(member.type)) {
      result.searchable = member.type.elements
        .map(literalStringType)
        .filter((name): name is string => name !== null)
    } else if (key === "versions") {
      const versions = parseVersions(member.type, sourceFile, resolveCtx, modelName)
      if (versions !== undefined) result.versions = versions
    } else if (key === "membership") {
      result.membership = parseMembership(member.type, modelName)
    } else if (key === "tenanted") {
      result.tenanted = parseTenancy(member.type, modelName)
    } else if (key === "tableName" || key === "label" || key === "labelPlural") {
      const text = literalStringType(member.type)
      if (text !== null) result[key] = text
    }
  }

  return result
}

function hasCompositeWrapper(typeNode: ts.TypeNode, wrapperName: string): boolean {
  if (!ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) return false
  if (typeNode.typeName.text === wrapperName) return true
  if (
    typeNode.typeName.text === "WithTimestamps" ||
    typeNode.typeName.text === "WithSoftDelete" ||
    typeNode.typeName.text === "WithPublishable"
  ) {
    const inner = typeNode.typeArguments?.[0]
    if (inner) return hasCompositeWrapper(inner, wrapperName)
  }
  return false
}

function parseModelMeta(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  modelName: string,
  fieldsArg: ts.TypeNode,
  fields: Record<string, FieldAstV2>,
  resolveCtx: ResolveContext,
  warnings: string[],
): {
  tableName: string
  access: Record<string, unknown>
  options: Record<string, unknown>
  indexes: unknown[]
  constraints: unknown[]
  hooks: Record<string, ParsedModelHook>
  validators: Record<string, ParsedModelHook>
  searchFields: string[]
  cache: ParsedModelCache | undefined
  mcp: ModelMcpAst | undefined
  source: Record<string, unknown> | undefined
  erasure: ModelErasureAst | undefined
  children: Record<string, ModelMcpChildAst> | undefined
  site: ModelSiteAst | undefined
  webhooks: ModelWebhooksAst | undefined
  emails: ModelEmailsAst | undefined
} {
  const literal = parseMetaLiteral(metaArg, sourceFile, resolveCtx, modelName)
  const singleton = literal.singleton === true
  const tableName =
    literal.tableName ?? (singleton ? `_global_${toSnakeCase(modelName)}` : toSnakeCase(modelName))

  const timestamps =
    literal.timestamps ??
    (hasCompositeWrapper(fieldsArg, "WithTimestamps") ||
      (fields["created_at"] !== undefined && fields["updated_at"] !== undefined))

  const softDelete =
    literal.softDelete ??
    (hasCompositeWrapper(fieldsArg, "WithSoftDelete") || fields["deleted_at"] !== undefined)

  const options: Record<string, unknown> = {}
  if (singleton) options.singleton = true
  if (timestamps) options.timestamps = true
  if (softDelete) options.softDelete = true
  if (literal.autoLocalize === true) options.autoLocalize = true
  if (literal.versions !== undefined) options.versions = literal.versions
  if (literal.label !== undefined) options.label = literal.label
  if (literal.labelPlural !== undefined) options.labelPlural = literal.labelPlural
  if (literal.membership !== undefined) options.membership = literal.membership
  if (literal.tenanted !== undefined) options.tenanted = literal.tenanted

  const access = parseModelAccess(metaArg, sourceFile, modelName, fields, resolveCtx)
  refuseBareValues(access, modelName, fields)
  if (literal.versions !== undefined) assertVersionsWithoutFieldRules(access, modelName)

  const cache = parseModelCache(metaArg, sourceFile)
  if (cache !== undefined) assertCacheIsServable(cache, access, fields, modelName, literal.tenanted)

  const resolved = resolveModelChildren(modelName, parseModelChildren(metaArg), parseModelMcp(metaArg), warnings)
  const mcp =
    resolved.mcp === undefined
      ? undefined
      : assertMcpIsServable(resolved.mcp, {
          name: modelName,
          access,
          fields,
          options,
          hasVersions: literal.versions !== undefined,
          ...(resolved.children !== undefined && { children: resolved.children }),
        })

  return {
    tableName,
    access,
    options,
    searchFields: resolveSearchFields(literal.searchable, fields, modelName),
    indexes: parseModelIndexes(metaArg, sourceFile, modelName, fields, resolveCtx),
    constraints: parseModelConstraints(metaArg, sourceFile, modelName, fields, resolveCtx),
    hooks: parseModelHooks(metaArg, sourceFile, modelName),
    validators: parseModelValidators(metaArg, sourceFile, modelName, fields),
    // Always present, possibly undefined: a conditional spread here infers the key away entirely
    // and the caller cannot destructure it. emitModel is what decides whether it reaches the AST.
    cache,
    mcp,
    source: parseModelSource(metaArg, modelName),
    erasure: assertErasureIsServable(parseModelErasure(metaArg), { name: modelName, fields, options }),
    children: resolved.children,
    site: assertSiteIsServable(parseModelSite(metaArg), { name: modelName, fields, options }),
    webhooks: assertWebhooksAreServable(parseNamedBlock(metaArg, "webhooks", parseWebhookEntry), modelName),
    emails: assertEmailsAreDeclared(
      parseNamedBlock(metaArg, "emails", (node) => parseEmailEntry(node, sourceFile)),
      modelName,
    ),
  }
}

/**
 * Refuse a cache declaration the runtime cannot honour, naming the model and the reason.
 *
 * Both checks exist because the failure they prevent is silent. A public entry on a caller-varying
 * table serves one user's rows to another and looks like a cache hit. `rows: true` on a table with
 * no primary key is simply never registered, and reads stay exactly as fast as they were with a
 * setting in the schema saying otherwise.
 *
 * Checked here rather than left to the server for the same reason the constraint operands are: the
 * message can name what the author wrote.
 */
function assertCacheIsServable(
  cache: ParsedModelCache,
  access: Record<string, unknown>,
  fields: Record<string, FieldAstV2>,
  model: string,
  tenanted: ParsedTenancy | undefined,
): void {
  if (cache.public === true) {
    if (tenanted !== undefined) {
      throw new Error(
        `Model "${model}": \`cache.public\` cannot be used on a \`tenanted\` model. ` +
          `Every read is filtered to the caller's tenant, so a shared public cache entry ` +
          `would serve one tenant's rows to another. Use \`cache: { enabled: true }\` for ` +
          `per-user entries, or remove \`tenanted\` if the table is not tenant-scoped.`,
      )
    }
    if (isIdentityDependent(access["read"])) {
      throw new Error(
        `Model "${model}": \`cache.public\` cannot be used with an \`access.read\` rule that ` +
          `varies by caller. A public cache entry is shared by everyone, so one caller's rows ` +
          `would be served to another. Use \`cache: { enabled: true }\` for per-user entries, or ` +
          `make the read rule row-independent: a rule like \`Lte<"published_at", Now>\` varies by ` +
          `row without varying by caller and is safe to share.`,
      )
    }
  }

  if (cache.rows === true) {
    const keyed = Object.keys(fields).filter((f) => fields[f]?.["primaryKey"] === true)
    if (keyed.length === 0) {
      throw new Error(
        `Model "${model}": \`cache.rows\` needs a primary key, because the row cache's key IS the ` +
          `primary key, so there is nothing to cache by. Declare one, or drop \`rows\` and keep the ` +
          `response cache, which has no such requirement.`,
      )
    }
  }

  assertTtlIsInRange(cache.maxTtl, model)
}

/**
 * The columns Studio's list view searches, from either way of saying so.
 *
 * Two spellings, because they answer different questions: `Searchable<string>` on the field says
 * *this column is worth searching*, and `searchable: ["title", "name"]` on the model says *search
 * these, in this order*, which matters because the list view filters on the first one. A model
 * using both gets the explicit order first and any remaining flagged columns after it.
 *
 * A name that matches no field throws rather than being dropped. Silently ignoring it is how this
 * whole feature came to be inert: the declaration compiled and nothing downstream ever saw it.
 */
function resolveSearchFields(
  declared: string[] | undefined,
  fields: Record<string, FieldAstV2>,
  modelName: string,
): string[] {
  const ordered: string[] = []

  for (const name of declared ?? []) {
    if (fields[name] === undefined) {
      throw new Error(
        `Model "${modelName}": \`searchable\` names "${name}", which is not a field on this model. ` +
          `Searchable columns are: ${Object.keys(fields).join(", ")}.`,
      )
    }
    if (!ordered.includes(name)) ordered.push(name)
  }

  for (const [name, field] of Object.entries(fields)) {
    if (field.annotations?.platform?.searchable !== true) continue
    if (!ordered.includes(name)) ordered.push(name)
  }

  return ordered
}

/**
 * The bounds the admin API already enforces, enforced where the number was written.
 *
 * `cache_max_ttl` is refused outside 0 to 86400 by `PATCH /admin/v1/config/rest`, and a declared cap
 * is the same quantity. Left to the server, an out-of-range `maxTtl` reaches it as part of a
 * manifest rather than a request (nothing refuses a manifest), and the ceiling it produces is
 * whatever the arithmetic makes of it: a negative cap reads as "no cap declared" and permits more
 * than the author asked for, which is the one direction a ceiling must never move in.
 */
function assertTtlIsInRange(ttl: number | undefined, model: string): void {
  if (ttl === undefined) return
  if (!Number.isInteger(ttl)) {
    throw new Error(
      `Model "${model}": \`cache.maxTtl\` must be a whole number of seconds, not ${ttl}.`,
    )
  }
  if (ttl < 0 || ttl > MAX_CACHE_TTL_SECONDS) {
    throw new Error(
      `Model "${model}": \`cache.maxTtl\` must be between 0 and ${MAX_CACHE_TTL_SECONDS} seconds ` +
        `(24 hours), not ${ttl}. That is the same bound the admin API enforces on the project-wide ` +
        `cache TTL, and a declaration outside it is not a cap the runtime can apply.`,
    )
  }
}

/** The admin API's bound on a cache TTL, in seconds. */
const MAX_CACHE_TTL_SECONDS = 86_400

/**
 * Refuse a model that declares both `versions` and per-column rules.
 *
 * A version snapshot is opaque `jsonb`. `supatype_mask` is driven by security labels on a specific
 * table's column and rewrites references to *that* column; the view tier puts the same expression in
 * a view over the real columns. Neither can see inside a snapshot, so a masked value would sit in
 * plain sight in `<table>_versions` for anyone able to read it, and there is no narrower grant to
 * hide it behind now that drafts are visible to the record's creator.
 *
 * Refused here rather than left to the engine for the same reason the constraint operands are: the
 * message can name the model and the columns the author wrote.
 */
function assertVersionsWithoutFieldRules(access: Record<string, unknown>, model: string): void {
  const fields = access["fields"]
  if (typeof fields !== "object" || fields === null) return
  const masked = Object.keys(fields)
  if (masked.length === 0) return

  throw new Error(
    `Model "${model}": \`versions\` and \`access.fields\` cannot both be declared. ` +
      `A version snapshot is opaque JSONB, so the per-column rules on ` +
      `${masked.map((c) => `\`${c}\``).join(", ")} cannot be enforced inside it and the value would ` +
      `be readable in the versions table. Drop one: keep the field rules, or version a model that ` +
      `does not mask a column.`,
  )
}

/**
 * Operands a `CHECK` cannot evaluate, and why.
 *
 * All of these are legal in an access rule, which is exactly why they need refusing here rather
 * than left to fail at `CREATE TABLE`: the vocabulary is shared, so the mistake is easy and the
 * error Postgres gives for it names nothing useful.
 */
const CONSTRAINT_FORBIDDEN_OPERANDS: Record<string, string> = {
  authUid: "a CHECK constraint cannot see who is writing",
  authRole: "a CHECK constraint cannot see who is writing",
  claim: "a CHECK constraint cannot read the caller's JWT",
  role: "a CHECK constraint cannot see the caller's role",
  now: "a row valid on insert would become invalid on update, so a constraint cannot read the clock",
  startOf: "a constraint cannot read the clock",
  ago: "a constraint cannot read the clock",
  fromNow: "a constraint cannot read the clock",
  rows: "a CHECK constraint cannot query another table",
  exists: "a CHECK constraint cannot query another table",
  memberOf: "a CHECK constraint cannot query the members table",
}

/**
 * Walk a parsed constraint node and refuse anything the database cannot enforce as a `CHECK`.
 *
 * Walks the parsed form rather than the syntax, so a node reached through `Any`, `All` or `Not`
 * is checked the same as a top-level one.
 */
function assertConstraintIsEnforceable(node: unknown, model: string, index: number): void {
  if (Array.isArray(node)) {
    for (const item of node) assertConstraintIsEnforceable(item, model, index)
    return
  }
  if (!isJsonObject(node)) return

  const record = node
  for (const key of ["type", "kind"]) {
    const value = record[key]
    if (typeof value !== "string") continue
    const why = CONSTRAINT_FORBIDDEN_OPERANDS[value]
    if (why !== undefined) {
      throw new Error(
        `Model "${model}": constraint ${index + 1} uses \`${value}\`, which is not allowed in a ` +
          `constraint because ${why}. Move the rule to \`access\` if it depends on the caller.`,
      )
    }
  }
  for (const value of Object.values(record)) assertConstraintIsEnforceable(value, model, index)
}

/**
 * Resolve `Length<>` and `ItemCount<>` inside a constraint to the measure their column actually
 * takes, so the engine renders mechanically and never has to know about field kinds.
 *
 * Done here because this is the only layer that has both halves: the field's kind, and the table
 * the bounds modifiers already resolve against. The engine seeing `JSONB` cannot tell an array from
 * an object, and a second kind table in Rust is how `char_length(text[])` would come back in a new
 * file after being fixed once.
 */
function resolveConstraintMeasures(
  node: unknown,
  fields: Record<string, FieldAstV2>,
  model: string,
  index: number,
): void {
  if (Array.isArray(node)) {
    for (const item of node) resolveConstraintMeasures(item, fields, model, index)
    return
  }
  if (!isJsonObject(node)) return

  const record = node
  const kind = record["kind"]
  if (kind === "length" || kind === "itemCount") {
    const column = String(record["column"])
    const field = fields[column]
    if (!field) {
      throw new Error(
        `Model "${model}": constraint ${index + 1} measures \`${column}\`, which is not a field on ` +
          "this model. Measures need a declared field, because the measure depends on its type.",
      )
    }
    const measure = kind === "length" ? "length" : "items"
    const resolved = isFieldKind(field.kind)
      ? measureFormFor(field.kind, measure, { jsonIsArray: field["jsonArray"] === true })
      : { instead: `a ${field.kind} field cannot be measured that way` }
    if (resolved.form === undefined) {
      throw new Error(
        `Model "${model}": constraint ${index + 1} uses ` +
          `\`${kind === "length" ? "Length" : "ItemCount"}<"${column}">\`, but ` +
          `${resolved.instead}.`,
      )
    }
    record["form"] = resolved.form
    return
  }

  for (const value of Object.values(record)) {
    resolveConstraintMeasures(value, fields, model, index)
  }
}

/**
 * Read `constraints` from a model's meta.
 *
 * Reuses `parseAccessRule`, because a constraint *is* an access rule with a narrower operand set:
 * a second parser for the same node vocabulary would be two grammars to keep aligned, and they
 * would drift the first time either gained a node.
 */
function parseModelConstraints(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  modelName: string,
  fields: Record<string, FieldAstV2>,
  resolveCtx: ResolveContext,
): unknown[] {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return []

  const prop = metaArg.members.find(
    (member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "constraints",
  )
  if (!prop || !ts.isPropertySignature(prop) || !prop.type) return []

  if (!ts.isTupleTypeNode(prop.type)) {
    throw new Error(
      `Model "${modelName}": \`constraints\` must be a tuple, as in ` +
        `\`constraints: [Lte<"starts_at", "ends_at">]\`.`,
    )
  }

  return prop.type.elements.map((element, index) => {
    const parsed = parseAccessRule(element, sourceFile, resolveCtx)
    if (parsed["type"] === "private") {
      throw new Error(
        `Model "${modelName}": constraint ${index + 1}, ` +
          `\`${ownerText(element, sourceFile)}\`, is not a rule this vocabulary knows.`,
      )
    }
    assertConstraintIsEnforceable(parsed, modelName, index)
    resolveConstraintMeasures(parsed, fields, modelName, index)
    return parsed
  })
}

/** One lifecycle hook: `"fn-name"` or `{ function: "fn-name", timeout: 5000 }`. */
interface ParsedModelHook {
  function: string
  timeout?: number
  onUnavailable?: "reject" | "log"
  /** An after-hook's `columns: "all"`; absent means the default, `"safe"`. */
  columns?: "all"
  /** An after-hook's own number of rows a call; absent means the server's default. */
  rowsPerCall?: number
  /** Only ever `false`: waiting behind a large save is the default, so `true` is not carried. */
  waitForLargeSaves?: false
}

/**
 * Read `validate` from a model's meta: field name to the function that checks it.
 *
 * Strict for the same reason `parseModelHooks` is: a validator that silently never fires is the
 * failure this feature cannot have. An entry that is neither a string nor an object with a
 * `function` name is dropped here and reported by `validateModelHooks`, which fails the push.
 *
 * Keyed by the **field** as written, not the column: the extractor resolves the two, and a validator
 * naming a field the model does not declare is an error worth catching here where the message can
 * list what the model does have.
 */
function parseModelValidators(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  modelName: string,
  fields: Record<string, FieldAstV2>,
): Record<string, ParsedModelHook> {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return {}

  const prop = metaArg.members.find(
    (member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "validate",
  )
  if (!prop || !ts.isPropertySignature(prop) || !prop.type) return {}
  if (!ts.isTypeLiteralNode(prop.type)) {
    throw new Error(
      `Model "${modelName}": \`validate\` must be an object mapping a field to a function name, ` +
        'as in `validate: { setupItems: "validate-setup-items" }`.',
    )
  }

  const out: Record<string, ParsedModelHook> = {}
  for (const member of prop.type.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const field = getPropertyName(member.name)
    if (!field) continue

    if (!Object.prototype.hasOwnProperty.call(fields, field)) {
      const known = Object.keys(fields).join(", ")
      throw new Error(
        `Model "${modelName}": \`validate\` names "${field}", which is not a field on this model. ` +
          `Fields are: ${known}.`,
      )
    }

    const parsed = parseModelHookValue(member.type, sourceFile, { model: modelName, path: `validate.${field}`, afterHook: false })
    if (parsed === null) {
      throw new Error(
        `Model "${modelName}": the validator for "${field}" must be a function name, or an object ` +
          'with a `function` name, as in `{ function: "check-it", timeout: 5000 }`.',
      )
    }
    out[field] = parsed
  }
  return out
}

/**
 * Read `hooks` from a model's meta.
 *
 * Deliberately strict: an entry that is neither a string nor an object with a `function` name is
 * **dropped**, and `validateModelHooks` then reports the model whose hook did not survive. A hook
 * silently not firing is the failure this feature cannot have, so an unreadable declaration must
 * fail the push rather than extract to nothing.
 *
 * `columns` is kept only on an after-hook: a before-hook sees the request rather than the stored
 * row, so there is nothing for it to choose.
 */
function parseModelHooks(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  modelName: string,
): Record<string, ParsedModelHook> {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return {}

  const hooksProp = metaArg.members.find(
    (member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "hooks",
  )
  if (!hooksProp || !ts.isPropertySignature(hooksProp) || !hooksProp.type) return {}
  if (!ts.isTypeLiteralNode(hooksProp.type)) return {}

  const hooks: Record<string, ParsedModelHook> = {}
  for (const member of hooksProp.type.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const event = getPropertyName(member.name)
    if (!event || !(HOOK_EVENTS as readonly string[]).includes(event)) continue

    const parsed = parseModelHookValue(member.type, sourceFile, {
      model: modelName,
      path: `hooks.${event}`,
      afterHook: isAfterHookEvent(event),
    })
    if (parsed !== null) hooks[event] = parsed
  }
  return hooks
}

/** Where a hook or validator entry is, for a message, and whether it is an after-hook. */
interface HookPlace {
  model: string
  /** The entry, such as `hooks.afterChange`. */
  path: string
  afterHook: boolean
}

/**
 * An after-hook's `rowsPerCall`. Refused here, which fails the push, rather than left for the server
 * to bring into range: a hook written for 5,000 rows a call should not find out in production.
 */
function parseRowsPerCall(node: ts.TypeNode, place: HookPlace): number {
  const named = `Model "${place.model}": \`${place.path}.rowsPerCall\``
  if (!place.afterHook) {
    throw new Error(`${named} has no meaning: only an after-hook's rows are sent in several calls. Remove it.`)
  }
  const value = ts.isLiteralTypeNode(node) && ts.isNumericLiteral(node.literal) ? Number(node.literal.text) : NaN
  if (!Number.isInteger(value) || value < 1 || value > MAX_ROWS_PER_CALL) {
    throw new Error(
      `${named} must be a whole number from 1 to ${MAX_ROWS_PER_CALL}. It is how many rows one call carries, ` +
        `${DEFAULT_ROWS_PER_CALL} when left out. A save with more rows is sent in several calls.`,
    )
  }
  return value
}

/** An after-hook's `waitForLargeSaves`. Refused like `rowsPerCall`, so a typo cannot pass as the default. */
function parseWaitForLargeSaves(node: ts.TypeNode, place: HookPlace): boolean {
  const named = `Model "${place.model}": \`${place.path}.waitForLargeSaves\``
  if (!place.afterHook) {
    throw new Error(`${named} has no meaning: only an after-hook's saves can be queued. Remove it.`)
  }
  const kind = ts.isLiteralTypeNode(node) ? node.literal.kind : undefined
  if (kind !== ts.SyntaxKind.TrueKeyword && kind !== ts.SyntaxKind.FalseKeyword) {
    throw new Error(
      `${named} must be true or false. It is whether later saves wait while a very large one is sent, ` +
        "true when left out.",
    )
  }
  return kind === ts.SyntaxKind.TrueKeyword
}

/** The options written in a hook's object form, by name. */
function hookOptionNodes(node: ts.TypeLiteralNode): Map<string, ts.TypeNode> {
  const options = new Map<string, ts.TypeNode>()
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    if (key) options.set(key, member.type)
  }
  return options
}

/** A string literal that is not blank, which is what a function name has to be. */
function functionName(node: ts.TypeNode | undefined): string | undefined {
  const value = node ? literalStringType(node) : null
  return value !== null && value.trim().length > 0 ? value : undefined
}

/** The options every hook and validator takes. */
function commonHookOptions(
  options: Map<string, ts.TypeNode>,
  sourceFile: ts.SourceFile,
): Pick<ParsedModelHook, "timeout" | "onUnavailable"> {
  const timeoutNode = options.get("timeout")
  const timeout = timeoutNode ? parseNumericTypeArg(timeoutNode, sourceFile) : undefined
  const unavailableNode = options.get("onUnavailable")
  const onUnavailable = unavailableNode ? literalStringType(unavailableNode) : null
  return {
    ...(timeout !== undefined && { timeout }),
    ...((onUnavailable === "reject" || onUnavailable === "log") && { onUnavailable }),
  }
}

/** The options that mean something only on an after-hook. */
function afterHookOptions(
  options: Map<string, ts.TypeNode>,
  place: HookPlace,
): Pick<ParsedModelHook, "columns" | "rowsPerCall" | "waitForLargeSaves"> {
  const columns = options.get("columns")
  const rows = options.get("rowsPerCall")
  const wait = options.get("waitForLargeSaves")
  const allColumns = place.afterHook && columns !== undefined && literalStringType(columns) === "all"
  const rowsPerCall = rows ? parseRowsPerCall(rows, place) : undefined
  const waits = wait ? parseWaitForLargeSaves(wait, place) : true
  return {
    ...(allColumns && { columns: "all" as const }),
    ...(rowsPerCall !== undefined && { rowsPerCall }),
    ...(!waits && { waitForLargeSaves: false as const }),
  }
}

/** A hook or validator entry; the after-hook options are read only for an after-hook, where they mean something. */
function parseModelHookValue(
  node: ts.TypeNode,
  sourceFile: ts.SourceFile,
  place: HookPlace,
): ParsedModelHook | null {
  const literal = literalStringType(node)
  if (literal !== null) {
    return literal.trim().length > 0 ? { function: literal } : null
  }
  if (!ts.isTypeLiteralNode(node)) return null

  const options = hookOptionNodes(node)
  const extras = { ...commonHookOptions(options, sourceFile), ...afterHookOptions(options, place) }
  const fn = functionName(options.get("function"))
  return fn === undefined ? null : { function: fn, ...extras }
}

/**
 * Read `indexes` from a model's meta. An alias is read as what it names, at every level. What cannot
 * be read is refused: a skipped index, or a unique one short of a field, enforces something else.
 */
function parseModelIndexes(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  modelName: string,
  fields: Record<string, FieldAstV2>,
  resolveCtx: ResolveContext,
): unknown[] {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return []

  const prop = metaArg.members.find((member) => member.name !== undefined && getPropertyName(member.name) === "indexes")
  if (!prop) return []

  const list = ts.isPropertySignature(prop) && prop.type ? resolveIndexPart(prop.type, sourceFile, resolveCtx) : undefined
  if (!list || !ts.isTupleTypeNode(list)) {
    throw new Error(
      `Model "${modelName}": \`indexes\` must be a tuple of indexes, as in \`indexes: [{ fields: ["email"]; unique: true }]\`.`,
    )
  }

  return list.elements.map((element, index) => {
    const where = `Model "${modelName}": index ${index + 1}`
    const literal = resolveAccessLiteral(resolveIndexPart(element, sourceFile, resolveCtx), sourceFile, resolveCtx)
    if (!literal) {
      throw new Error(`${where}, \`${ownerText(element, sourceFile)}\`, must be an object type, or an alias for one declared in the schema's files.`)
    }
    refuseUnknownIndexOptions(literal, modelName)
    return parseModelIndex(literal, where, fields, (node) => resolveIndexPart(node, sourceFile, resolveCtx))
  })
}

/** A part of an index declaration, with aliases, `readonly` and parentheses taken off. */
function resolveIndexPart(node: ts.TypeNode, sourceFile: ts.SourceFile, resolveCtx: ResolveContext): ts.TypeNode {
  if (ts.isParenthesizedTypeNode(node)) return resolveIndexPart(node.type, sourceFile, resolveCtx)
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword) {
    return resolveIndexPart(node.type, sourceFile, resolveCtx)
  }
  const resolved = resolveTypeNode(node, sourceFile, resolveCtx)
  return resolved === node ? node : resolveIndexPart(resolved, sourceFile, resolveCtx)
}

/** One index, from its options written out. `where` names it in an error. */
function parseModelIndex(
  literal: ts.TypeLiteralNode,
  where: string,
  fields: Record<string, FieldAstV2>,
  resolve: (node: ts.TypeNode) => ts.TypeNode,
): Record<string, unknown> {
  const options = new Map<string, ts.TypeNode>()
  for (const member of literal.members) {
    const key = member.name === undefined ? null : getPropertyName(member.name)
    if (key === null || !ts.isPropertySignature(member) || !member.type) {
      throw new Error(`${where}: every option must be written as \`name: value\`.`)
    }
    options.set(key, resolve(member.type))
  }

  const indexDef: Record<string, unknown> = { using: "btree", unique: false }

  const name = options.get("name")
  if (name) {
    const text = literalStringType(name)
    if (text === null) throw new Error(`${where}: \`name\` must be a string literal.`)
    indexDef.name = text
  }

  const unique = options.get("unique")
  if (unique) {
    indexDef.unique = isBooleanLiteralType(unique, true)
    if (!indexDef.unique && !isBooleanLiteralType(unique, false)) {
      throw new Error(`${where}: \`unique\` must be \`true\`, or left out.`)
    }
  }

  for (const key of ["using", "distance"] as const) {
    const value = options.get(key)
    if (value) indexDef[key] = indexOption(key, literalStringType(value))
  }

  const list = options.get("fields")
  const names = list && ts.isTupleTypeNode(list) ? list.elements.map((element) => literalStringType(resolve(element))) : []
  if (names.length === 0 || names.includes(null)) {
    throw new Error(`${where}: \`fields\` must be a tuple of field names, at least one, as in \`fields: ["email"]\`.`)
  }
  indexDef.fields = names.filter((field) => field !== null).map((field) => resolveIndexFieldName(field, fields))
  return indexDef
}

/** The options an index takes, as `ModelIndex` in `@supatype/types` lists them. */
const INDEX_KEYS: readonly string[] = ["name", "fields", "unique", "using", "distance"]

/**
 * Refuses an index option the extractor does not read. TypeScript does not report one, and dropping
 * it changes what the index means: without its `where`, a unique index covers every row.
 */
function refuseUnknownIndexOptions(index: ts.TypeLiteralNode, modelName: string): void {
  for (const member of index.members) {
    const key = member.name === undefined ? null : getPropertyName(member.name)
    if (key !== null && !INDEX_KEYS.includes(key)) {
      throw new Error(`Model "${modelName}": \`${key}\` is not an option of an index. The options are ${INDEX_KEYS.join(", ")}.`)
    }
  }
}

/** The values `ModelIndex.using` and `ModelIndex.distance` accept, as `@supatype/types` lists them. */
const INDEX_OPTIONS = {
  using: ["btree", "gin", "gist", "hnsw", "brin"],
  distance: ["cosine", "l2", "innerProduct"],
} as const

/** An index option's value, refused when it is not one the engine knows. */
function indexOption(key: keyof typeof INDEX_OPTIONS, value: string | null): string {
  const allowed: readonly string[] = INDEX_OPTIONS[key]
  if (value === null || !allowed.includes(value)) {
    throw new Error(`An index's \`${key}\` must be one of ${allowed.map((v) => `"${v}"`).join(", ")}.`)
  }
  return value
}

function resolveIndexFieldName(fieldName: string, fields: Record<string, FieldAstV2>): string | null {
  if (fields[fieldName] !== undefined) {
    const field = fields[fieldName]
    if (field.kind === "relation" && field.annotations?.db?.foreignKey) {
      return field.annotations.db.foreignKey as string
    }
    return fieldName
  }
  return fieldName
}

/**
 * Resolve an `access:` annotation to its rule object.
 *
 * `access` may be written inline (`access: { read: Public }`) or factored into a
 * shared type alias (`access: CmsPublicReadAdminWrite`), the latter is the
 * natural way to reuse one policy set across many models, so it has to resolve
 * through aliases and intersections, not just literals.
 *
 * Anything unresolvable throws. Returning `{}` here means "no access rules",
 * which the differ treats as "emit no RLS policies", so a typo or an
 * unsupported shape silently published a table with no row-level protection at
 * all. Failing the extract is the only safe outcome.
 */
/**
 * Nodes that parse but that the engine's RLS renderer does not know.
 *
 * `Length`, `ItemCount` and `Matches` exist for `constraints`, and they share a parser with access
 * rules because a constraint *is* an access rule with a narrower operand set. That reuse runs both
 * ways: nothing stops someone writing `Gte<Length<"title">, Literal<5>>` in an `access` block, where
 * it would parse cleanly, reach an engine that has no case for it, and produce a policy that does
 * not say what the author wrote. Refusing here keeps the sharing honest until the RLS renderer
 * learns them.
 */
const CONSTRAINT_ONLY_NODES = new Set(["length", "itemCount", "matches"])

/** Where an access rule is attached: a model's table, or a bucket's `storage.objects`. */
type AccessRuleScope = "model" | "bucket"

function assertAccessRuleIsRenderable(
  node: unknown,
  model: string,
  operation: string,
  scope: AccessRuleScope = "model",
): void {
  if (Array.isArray(node)) {
    for (const item of node) assertAccessRuleIsRenderable(item, model, operation, scope)
    return
  }
  if (!isJsonObject(node)) return

  const record = node
  if (scope === "model" && record["kind"] === "folder") {
    throw new Error(
      `Model "${model}": \`Folder<>\` is not supported in an \`access\` rule (\`${operation}\`). ` +
        "It names a folder of an object's path, so it belongs in a bucket's rules.",
    )
  }
  // Operands are tagged `kind`, rules `type`, so both are checked: `Matches` is a rule.
  const tag = [record["kind"], record["type"]].find(
    (value) => typeof value === "string" && CONSTRAINT_ONLY_NODES.has(value),
  )
  if (typeof tag === "string") {
    const spelled = { length: "Length", itemCount: "ItemCount", matches: "Matches" }[tag] ?? tag
    throw new Error(
      `Model "${model}": \`${spelled}<>\` is not supported in an \`access\` rule (\`${operation}\`). ` +
        "It belongs in `constraints`, which the database enforces for every writer.",
    )
  }
  for (const value of Object.values(record)) {
    assertAccessRuleIsRenderable(value, model, operation, scope)
  }
}

function parseModelAccess(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
  modelName: string,
  fields: Record<string, FieldAstV2>,
  resolveCtx: ResolveContext,
): Record<string, unknown> {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return {}
  const accessProp = metaArg.members.find(
    (member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "access",
  )
  if (!accessProp || !ts.isPropertySignature(accessProp) || !accessProp.type) {
    return {}
  }

  const literal = resolveAccessLiteral(accessProp.type, sourceFile, resolveCtx)
  if (!literal) {
    throw new Error(
      `Model "${modelName}": could not resolve its \`access\` rules from ` +
        `\`${accessProp.type.getText(sourceFile)}\`.\n` +
        `  access must be an object type, or a type alias for one:\n` +
        `    export type PublicReadAdminWrite = { read: Public; create: Role<"admin"> }\n` +
        `  A \`const … as const\` value cannot be used here, access is read from types, and\n` +
        `  rule names like Public / Role are types, not values.\n` +
        `  Refusing to continue: an unresolved access block would publish this table with no RLS.`,
    )
  }

  const access: Record<string, unknown> = {}
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    if (!key) continue

    // `update: { using, check }` splits which rows may be changed from what they
    // may be changed into. Flattened here into the two AST fields the engine
    // renders, so the engine never has to know about the sugar.
    if (key === "update") {
      const split = parseUpdateSplit(member.type, sourceFile, resolveCtx)
      if (split) {
        access["update"] = split.using
        if (split.check !== undefined) access["updateCheck"] = split.check
        continue
      }
    }

    if (key === "fields") {
      const fieldRules = parseFieldAccess(member.type, sourceFile, modelName, fields, resolveCtx)
      if (Object.keys(fieldRules).length > 0) access["fields"] = fieldRules
      continue
    }

    const rule = parseAccessRule(member.type, sourceFile, resolveCtx)
    assertAccessRuleIsRenderable(rule, modelName, key)
    access[key] = rule
  }

  if (Object.keys(access).length === 0) {
    throw new Error(
      `Model "${modelName}": \`access\` resolved to an empty rule set ` +
        `(from \`${accessProp.type.getText(sourceFile)}\`). Remove \`access\` if the table is ` +
        `intentionally unrestricted, or declare at least one of read/create/update/delete.`,
    )
  }
  return access
}

/**
 * `fields: { [column]: { read?, write? } }`, per-column narrowing of the table rules.
 *
 * Any rule the DSL can express is allowed. Enforcement is a query rewrite that
 * evaluates the rule per row with the caller's claims, so ownership, membership and
 * application roles all work here, none of which a column privilege could express.
 */
function parseFieldAccess(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  modelName: string,
  fields: Record<string, FieldAstV2>,
  resolveCtx?: ResolveContext,
): Record<string, Record<string, unknown>> {
  const literal = resolveCtx
    ? resolveAccessLiteral(typeNode, sourceFile, resolveCtx)
    : ts.isTypeLiteralNode(typeNode)
      ? typeNode
      : null
  if (!literal) {
    throw new Error(
      `Model "${modelName}": could not resolve \`access.fields\` from ` +
        `\`${typeNode.getText(sourceFile)}\`. It must be an object type, or a type ` +
        `alias for one: \`fields: { salary: { read: Private } }\`.`,
    )
  }

  const out: Record<string, Record<string, unknown>> = {}
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const declared = getPropertyName(member.name)
    if (!declared) continue
    // A privilege is granted on a column, and a relation field is not one --
    // `author` is stored as `author_id`. Same mapping the index builder uses.
    // Names that match nothing are passed through rather than rejected: composite
    // wrappers expand into columns this map never sees, so a hard error here would
    // refuse valid schemas. Postgres rejects the unknown column at push instead.
    const column = resolveIndexFieldName(declared, fields) ?? declared

    const columnLiteral = resolveCtx
      ? resolveAccessLiteral(member.type, sourceFile, resolveCtx)
      : ts.isTypeLiteralNode(member.type)
        ? member.type
        : null
    if (!columnLiteral) {
      throw new Error(
        `Model "${modelName}": \`access.fields.${column}\` must be an object with ` +
          `\`read\` and/or \`write\`, found \`${member.type.getText(sourceFile)}\`.`,
      )
    }

    const rules: Record<string, unknown> = {}
    for (const opMember of columnLiteral.members) {
      if (!ts.isPropertySignature(opMember) || !opMember.type) continue
      const operation = getPropertyName(opMember.name)
      if (operation !== "read" && operation !== "write") {
        throw new Error(
          `Model "${modelName}": \`access.fields.${column}\` may only contain ` +
            `\`read\` and \`write\`, found "${operation}".`,
        )
      }
      rules[operation] = parseAccessRule(opMember.type, sourceFile, resolveCtx)
    }

    // An empty `{}` reads as "this column is restricted" but restricts nothing.
    if (Object.keys(rules).length === 0) {
      throw new Error(
        `Model "${modelName}": \`access.fields.${column}\` declares no rules. ` +
          `Give it a \`read\` or a \`write\`, or remove the entry.`,
      )
    }
    out[column] = rules
  }
  return out
}

/**
 * `update: { using: …, check: … }`, or null when `update` is a plain rule.
 *
 * An update policy has two halves: `USING` picks which existing rows may be
 * modified, `WITH CHECK` constrains what they may become. One rule for both is the
 * right default and what every existing schema means, but it makes "an editor may
 * move a post between their own sites" inexpressible, because the row they are
 * changing and the row they are changing it into are judged by the same predicate.
 */
function parseUpdateSplit(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx?: ResolveContext,
): { using: Record<string, unknown>; check?: Record<string, unknown> } | null {
  const literal = resolveCtx
    ? resolveAccessLiteral(typeNode, sourceFile, resolveCtx)
    : ts.isTypeLiteralNode(typeNode)
      ? typeNode
      : null
  if (!literal) return null

  let using: ts.TypeNode | undefined
  let check: ts.TypeNode | undefined
  for (const member of literal.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const name = getPropertyName(member.name)
    if (name === "using") using = member.type
    else if (name === "check") check = member.type
    else if (name !== undefined) {
      throw new Error(
        `\`update\` may only contain \`using\` and \`check\`, found "${name}".`,
      )
    }
  }

  // Not the split form at all, an object with neither key is some other shape.
  if (!using && !check) return null
  if (!using) {
    throw new Error(
      "`update: { check }` needs a `using` rule too, without it no row is " +
        "selectable for update, so the check can never apply.",
    )
  }

  const parsed: { using: Record<string, unknown>; check?: Record<string, unknown> } = {
    using: parseAccessRule(using, sourceFile, resolveCtx),
  }
  if (check) parsed.check = parseAccessRule(check, sourceFile, resolveCtx)
  return parsed
}

/** Walk aliases/intersections down to the object type holding the access rules. */
function resolveAccessLiteral(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
  depth = 0,
): ts.TypeLiteralNode | null {
  if (depth > 16) return null
  if (ts.isTypeLiteralNode(typeNode)) return typeNode

  if (ts.isIntersectionTypeNode(typeNode)) {
    const members: ts.TypeElement[] = []
    for (const part of typeNode.types) {
      const resolved = resolveAccessLiteral(part, sourceFile, resolveCtx, depth + 1)
      if (!resolved) return null
      members.push(...resolved.members)
    }
    return ts.factory.createTypeLiteralNode(members)
  }

  if (ts.isTypeReferenceNode(typeNode)) {
    const expanded = tryResolveTypeReference(typeNode, sourceFile, resolveCtx)
    if (expanded) return resolveAccessLiteral(expanded, sourceFile, resolveCtx, depth + 1)
  }

  if (needsChecker(typeNode)) {
    const resolved = resolveTypeNode(typeNode, sourceFile, resolveCtx)
    if (resolved !== typeNode) {
      return resolveAccessLiteral(resolved, sourceFile, resolveCtx, depth + 1)
    }
  }

  return null
}

/**
 * `access` rules may be declared in a different file from the model (a shared
 * alias), and `getText(file)` reads the given file's text at the node's offsets
 *- so passing the model's file for a node owned by another one yielded garbage
 * and every rule silently fell through to `private`. Always read a node's text
 * from the file that actually owns it.
 */
function ownerText(node: ts.Node, fallback: ts.SourceFile): string {
  const own = node.pos >= 0 ? node.getSourceFile() : undefined
  return node.getText(own ?? fallback)
}

/**
 * The string an access rule's type argument spells, as in `Role<"editor">`.
 *
 * Read from the literal itself. Stripping quote characters from the source text instead turned
 * `Role<"o'brien">` into the role `obrien`, a different role, so the intended one was denied with
 * nothing said (E26).
 */
function ruleStringArg(arg: ts.TypeNode, rule: string, sourceFile: ts.SourceFile): string {
  if (ts.isLiteralTypeNode(arg) && ts.isStringLiteral(arg.literal)) return arg.literal.text
  throw new Error(
    `\`${rule}<>\` takes a string literal, as in \`${rule}<"name">\`, but found \`${ownerText(arg, sourceFile)}\`.`,
  )
}

/** A role name from `Role<>` or `BucketRole<>`, refused when it holds a quote character. */
function roleNameArg(arg: ts.TypeNode, rule: string, sourceFile: ts.SourceFile): string {
  return assertRoleNameHasNoQuote(ruleStringArg(arg, rule, sourceFile), `\`${rule}<>\``)
}

/**
 * Every access rule the parser accepts, with the form it is written in. The parser's switch is
 * typed against these names, so a rule added to one and not the other does not compile, and the
 * unknown-rule error lists them from here. A hand-written list there had left out three.
 */
const ACCESS_RULE_FORMS = {
  Public: "Public",
  Private: "Private",
  LoggedIn: "LoggedIn",
  Owner: 'Owner<"field">',
  OwnerFrom: 'OwnerFrom<"relation">',
  Role: 'Role<"name">',
  Any: "Any<[rule, ...]>",
  All: "All<[rule, ...]>",
  Not: "Not<rule>",
  Eq: "Eq<left, right>",
  Neq: "Neq<left, right>",
  Gt: "Gt<left, right>",
  Gte: "Gte<left, right>",
  Lt: "Lt<left, right>",
  Lte: "Lte<left, right>",
  Like: "Like<left, right>",
  Matches: 'Matches<"column", "pattern">',
  IsNull: "IsNull<operand>",
  NotNull: "NotNull<operand>",
  Exists: "Exists<source>",
  In: 'In<"column", source>',
  MemberOf: 'MemberOf<"column", "minRole"?, "table"?>',
  BucketPublic: "BucketPublic",
  BucketPrivate: "BucketPrivate",
  BucketLoggedIn: "BucketLoggedIn",
  BucketOwner: "BucketOwner",
  BucketRole: 'BucketRole<"name">',
  Event: 'Event<"name">',
  Payload: 'Payload<"field", { kind: ... }>',
} as const

type AccessRuleName = keyof typeof ACCESS_RULE_FORMS

function isAccessRuleName(ref: string): ref is AccessRuleName {
  return Object.hasOwn(ACCESS_RULE_FORMS, ref)
}

/** Which declaration a rule belongs to: models take most, buckets and channels each their own. */
function ruleGroup(name: string): "model" | "bucket" | "channel" {
  if (name.startsWith("Bucket")) return "bucket"
  return name === "Event" || name === "Payload" ? "channel" : "model"
}

/** The error for a rule the parser does not know, listing every rule it does. */
function unknownAccessRuleMessage(ref: string): string {
  const forms = Object.entries(ACCESS_RULE_FORMS)
  const listed = (group: string): string =>
    forms.filter(([name]) => ruleGroup(name) === group).map(([, form]) => form).join(", ")
  return (
    `Unknown access rule "${ref}". Supported: ${listed("model")} ` +
    `(buckets also accept ${listed("bucket")}; a channel's send rule also accepts ${listed("channel")}).`
  )
}

/** A name that is not a built-in rule: a named alias standing for one, or an error naming it. */
function parseAccessAlias(
  typeNode: ts.TypeReferenceNode,
  ref: string,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext | undefined,
  depth: number,
): Record<string, unknown> {
  // Possibly parameterised, standing for a rule. Expanded before giving up, so
  // `SiteAccess<"site_id">` works.
  if (resolveCtx && depth < 16) {
    const expanded = resolveAccessAliasNode(typeNode, sourceFile, resolveCtx)
    if (expanded) return parseAccessRule(expanded, sourceFile, resolveCtx, depth + 1)
  }
  // Falling back to `private` here would silently deny an operation the author believed they had
  // granted, and with deny-by-default there is no longer any need for a permissive guess.
  throw new Error(unknownAccessRuleMessage(ref))
}

function parseAccessRule(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx?: ResolveContext,
  depth = 0,
): Record<string, unknown> {
  // Reuse a single rule from a shared set: `access: { read: Rules["read"] }`.
  if (ts.isIndexedAccessTypeNode(typeNode) && resolveCtx) {
    const member = resolveIndexedAccessRule(typeNode, sourceFile, resolveCtx)
    if (member) return parseAccessRule(member, sourceFile, resolveCtx)
    throw new Error(
      `Could not resolve access rule from \`${ownerText(typeNode, sourceFile)}\`. ` +
        `Reference a rule set member as \`Rules["read"]\`, where Rules is a type alias.`,
    )
  }

  if (!ts.isTypeReferenceNode(typeNode)) return { type: "private" }

  // `Rules.read` is a qualified name (namespace lookup), not a member of a type
  // alias: TypeScript rejects it, and it used to fall through to `private`,
  // silently denying an operation the author meant to grant.
  if (ts.isQualifiedName(typeNode.typeName)) {
    const text = ownerText(typeNode.typeName, sourceFile)
    const [head, ...rest] = text.split(".")
    throw new Error(
      `Access rule \`${text}\` is not valid: a member of a rule-set type must be written ` +
        `\`${head}["${rest.join(".")}"]\`, not \`${text}\`.`,
    )
  }

  const ref = ownerText(typeNode.typeName, sourceFile)
  if (!isAccessRuleName(ref)) return parseAccessAlias(typeNode, ref, sourceFile, resolveCtx, depth)
  switch (ref) {
    case "Public":
    case "BucketPublic":
      return { type: "public" }
    case "LoggedIn":
    case "BucketLoggedIn":
      return { type: "authenticated" }
    case "Private":
    case "BucketPrivate":
      return { type: "private" }
    case "BucketOwner":
      return { type: "owner", field: "owner_id" }
    case "Owner": {
      const args = typeNode.typeArguments ?? []
      const keyArg = args.length >= 2 ? args[1] : args[0]
      // Must match engine `AccessRule::Owner { field }` (see supatype-schema-engine parser/ast.rs).
      return {
        type: "owner",
        field: keyArg ? ruleStringArg(keyArg, "Owner", sourceFile) : "user_id",
      }
    }
    case "OwnerFrom": {
      const relationArg = typeNode.typeArguments?.[0]
      const relationField = relationArg
        ? ruleStringArg(relationArg, "OwnerFrom", sourceFile)
        : "owner"
      return { type: "owner", field: relationField }
    }
    case "Role":
    case "BucketRole": {
      const roleArg = typeNode.typeArguments?.[0]
      return {
        type: "role",
        roles: [roleArg ? roleNameArg(roleArg, ref, sourceFile) : "admin"],
      }
    }
    case "Any": {
      const listArg = typeNode.typeArguments?.[0]
      if (!listArg || !ts.isTupleTypeNode(listArg)) {
        throw new Error(
          `\`Any<>\` takes a tuple of rules, as in ` +
            `\`Any<[Role<"admin">, Owner<"author_id">]>\`.`,
        )
      }
      // An empty list would compile to a policy that grants nothing while
      // reading like a grant, the exact silent-denial failure the unknown-rule
      // branch below exists to prevent.
      if (listArg.elements.length === 0) {
        throw new Error(
          "`Any<[]>` grants nothing. List the rules that should allow access, or " +
            "use `Private` if denying is the intent.",
        )
      }
      return {
        type: "any",
        rules: listArg.elements.map((element) =>
          parseAccessRule(element, sourceFile, resolveCtx),
        ),
      }
    }
    case "All": {
      const listArg = typeNode.typeArguments?.[0]
      if (!listArg || !ts.isTupleTypeNode(listArg)) {
        throw new Error(
          '`All<>` takes a tuple of rules, as in `All<[Role<"editor">, NotNull<"published_at">]>`.',
        )
      }
      // Unlike `Any<[]>`, an empty `All` grants *everything*, an empty AND is
      // true. Reading as a restriction while imposing none is worse than an error.
      if (listArg.elements.length === 0) {
        throw new Error(
          "`All<[]>` restricts nothing and grants everything. List the rules that " +
            "must hold, or use `Public` if that is the intent.",
        )
      }
      return {
        type: "all",
        rules: listArg.elements.map((element) =>
          parseAccessRule(element, sourceFile, resolveCtx),
        ),
      }
    }
    case "Event":
      return parseEventRule(typeNode.typeArguments ?? [])
    case "Payload":
      return parsePayloadRule(typeNode.typeArguments ?? [])
    case "Not": {
      const inner = typeNode.typeArguments?.[0]
      if (!inner) {
        throw new Error('`Not<>` takes one rule, as in `Not<Role<"banned">>`.')
      }
      return { type: "not", rule: parseAccessRule(inner, sourceFile, resolveCtx) }
    }
    case "Eq":
    case "Neq":
    case "Gt":
    case "Gte":
    case "Lt":
    case "Lte":
    case "Like": {
      const args = typeNode.typeArguments ?? []
      if (args.length !== 2) {
        throw new Error(
          `\`${ref}<>\` takes two operands, as in \`${ref}<"author_id", AuthUid>\`.`,
        )
      }
      return {
        type: "compare",
        op: ref.toLowerCase(),
        left: parseAccessOperand(args[0]!, sourceFile),
        right: parseAccessOperand(args[1]!, sourceFile),
      }
    }
    case "Matches": {
      const args = typeNode.typeArguments ?? []
      if (args.length !== 2) {
        throw new Error(
          '`Matches<>` takes a column and a pattern, as in `Matches<"sku", "^[A-Z]{3}$">`.',
        )
      }
      const column = stringLiteralArg(args[0], "Matches", "column")
      const pattern = literalStringType(args[1])
      if (pattern === null) {
        throw new Error(
          '`Matches<>` needs a string literal pattern, as in `Matches<"sku", "^[A-Z]{3}$">`.',
        )
      }
      if (!isSqlIdentifier(column)) {
        throw new Error(`\`Matches<"${column}", ...>\` does not name a valid column.`)
      }
      // Validated here so an unparseable pattern is a CLI error naming the field, rather than a
      // Postgres error part way through a migration. Postgres regex is POSIX and JavaScript's is
      // not, so this catches malformed patterns, not every dialect difference.
      try {
        new RegExp(pattern)
      } catch {
        throw new Error(
          `\`Matches<"${column}", "${pattern}">\`: the pattern is not a valid regular expression.`,
        )
      }
      return { type: "matches", column, pattern }
    }
    case "IsNull":
    case "NotNull": {
      const operand = typeNode.typeArguments?.[0]
      if (!operand) {
        throw new Error(`\`${ref}<>\` takes one operand, as in \`${ref}<"deleted_at">\`.`)
      }
      return {
        type: "nullCheck",
        operand: parseAccessOperand(operand, sourceFile),
        isNull: ref === "IsNull",
      }
    }
    case "Exists": {
      const source = typeNode.typeArguments?.[0]
      if (!source) {
        throw new Error('`Exists<>` takes a source, as in `Exists<MySites>`.')
      }
      return {
        type: "exists",
        source: parseMembershipSource(source, sourceFile, resolveCtx),
      }
    }
    case "In": {
      const args = typeNode.typeArguments ?? []
      if (args.length !== 2) {
        throw new Error(
          '`In<>` takes a column and a source, as in `In<"site_id", MySites>`.',
        )
      }
      const column = parseAccessOperand(args[0]!, sourceFile)
      if (column["kind"] !== "column") {
        throw new Error(
          "`In<>`'s first argument must be a column name, the membership test is " +
            "about a column of the row being checked.",
        )
      }
      return {
        type: "in",
        column: column["name"],
        source: parseMembershipSource(args[1]!, sourceFile, resolveCtx),
      }
    }
    case "MemberOf":
      return parseMemberOfRule(typeNode.typeArguments ?? [])
    default: {
      const unhandled: never = ref
      throw new Error(unknownAccessRuleMessage(unhandled))
    }
  }
}

/** `MemberOf<"org_id", "writer", "org_members">`: the group column, then a minimum role and the members table. */
function parseMemberOfRule(args: readonly ts.TypeNode[]): Record<string, unknown> {
  if (args.length > 3) {
    throw new Error(
      "`MemberOf<>` takes at most three arguments: the column, a minimum role and the members table, " +
        'as in `MemberOf<"org_id", "writer">`.',
    )
  }
  const [columnArg, roleArg, tableArg] = args
  const column = stringLiteralArg(columnArg, "MemberOf", "column")
  const minRole = isOmitted(roleArg) ? undefined : parseRoleName(roleArg, "`MemberOf<>`", "minimum role")
  const table = isOmitted(tableArg) ? undefined : stringLiteralArg(tableArg, "MemberOf", "members table")
  return {
    type: "memberOf",
    column,
    ...(minRole !== undefined && { minRole }),
    ...(table !== undefined && { table }),
  }
}

/**
 * Expands a named alias to the type it stands for.
 *
 * This is what makes rules parameterisable, the type-level equivalent of
 * Payload's access-control factory:
 *
 * ```typescript
 * type SiteAccess<F extends string> = Any<[Role<"admin">, In<F, MySites>]>
 * access: { update: SiteAccess<"site_id"> }
 * ```
 *
 * Without it a rule had to be written inline at every use, and any alias, even an
 * unparameterised one: was reported as an unknown rule.
 */
function resolveAccessAliasNode(
  typeNode: ts.TypeReferenceNode,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
): ts.TypeNode | undefined {
  const expanded = tryResolveTypeReference(typeNode, sourceFile, resolveCtx)
  if (expanded && expanded !== typeNode) return expanded

  if (needsChecker(typeNode)) {
    const resolved = resolveTypeNode(typeNode, sourceFile, resolveCtx)
    if (resolved !== typeNode) return resolved
  }
  return undefined
}

/**
 * The set on the right of an `In<>`.
 *
 * Resolved through the same alias machinery as rules, so a shared
 * `type MySites = Rows<…>` can be reused across models, the parameterisation the
 * plan calls the type-level equivalent of Payload's access factory.
 */
function parseMembershipSource(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx?: ResolveContext,
): Record<string, unknown> {
  if (ts.isIndexedAccessTypeNode(typeNode) && resolveCtx) {
    const member = resolveIndexedAccessRule(typeNode, sourceFile, resolveCtx)
    if (member) return parseMembershipSource(member, sourceFile, resolveCtx)
  }

  if (ts.isTypeReferenceNode(typeNode) && !ts.isQualifiedName(typeNode.typeName)) {
    const ref = ownerText(typeNode.typeName, sourceFile)
    const args = typeNode.typeArguments ?? []

    if (ref === "Claim") {
      return parseAccessOperand(typeNode, sourceFile)
    }

    if (ref === "Rows") {
      const table = stringLiteralArg(args[0], "Rows", "table name")
      const column = stringLiteralArg(args[1], "Rows", "column name")
      const source: Record<string, unknown> = { kind: "rows", table, column }
      // The third argument narrows the source rows. Absent means "every row",
      // which is a lookup rather than a membership check, allowed, but rarely
      // what was meant, so it stays explicit rather than being defaulted.
      if (args[2]) {
        source["where"] = parseAccessRule(args[2], sourceFile, resolveCtx)
      }
      return source
    }

    if (ref === "Values") {
      const listArg = args[0]
      if (!listArg || !ts.isTupleTypeNode(listArg)) {
        throw new Error('`Values<>` takes a tuple, as in `Values<["draft", "review"]>`.')
      }
      if (listArg.elements.length === 0) {
        throw new Error("`Values<[]>` matches nothing. List the values, or use `Private`.")
      }
      // Not `parseAccessOperand`: there, a bare string is a *column*, which is
      // right for a comparison and wrong here. Inside a value list a string can
      // only be a value, so it is read as one, no `Literal<>` wrapper needed.
      return {
        kind: "literal",
        values: listArg.elements.map((element) => literalFromNode(element, sourceFile)),
      }
    }

    // A named alias for a source: `type MySites = Rows<…>`.
    if (resolveCtx) {
      const resolved = resolveAccessAliasNode(typeNode, sourceFile, resolveCtx)
      if (resolved) return parseMembershipSource(resolved, sourceFile, resolveCtx)
    }
  }

  throw new Error(
    `\`${ownerText(typeNode, sourceFile)}\` is not a valid membership source. Use ` +
      `Rows<"table", "column", Where>, Claim<"path"> or Values<[…]>.`,
  )
}

/** Interval units, matching `TimeUnit` in `@supatype/types` and the engine. */
const TIME_UNITS = [
  "seconds",
  "minutes",
  "hours",
  "days",
  "weeks",
  "months",
  "years",
] as const

/** Granularities for `StartOf<>`. */
const TRUNC_UNITS = ["day", "week", "month", "year"] as const

const isTimeUnit = isOneOf(TIME_UNITS)
const isTruncUnit = isOneOf(TRUNC_UNITS)

/**
 * `After<Base, { days: 30, hours: 9 }>` / `Before<...>`: a point in time plus or minus a
 * multi-unit duration.
 *
 * The interval is re-assembled from parsed integers and matched keywords, exactly as
 * `parseDurationOperand` does, so no author-supplied text reaches Postgres. A permissive
 * `"30 days 9 hours"` string would be raw SQL by another name.
 *
 * Direction is in the operand name rather than the sign of a component, which is the rule
 * `Ago`/`FromNow` already follow: a negative amount is refused with a message naming the
 * opposite operand, because relying on a double negative reads wrongly.
 */
function parseOffsetOperand(
  ref: "After" | "Before",
  args: readonly ts.TypeNode[],
  sourceFile: ts.SourceFile,
): Record<string, unknown> {
  if (args.length !== 2) {
    throw new Error(
      `\`${ref}<>\` takes a base and an interval, as in ` +
        `\`${ref}<StartOf<"day">, { days: 30, hours: 9 }>\`.`,
    )
  }

  const base = parseAccessOperand(args[0]!, sourceFile)
  const baseKind = typeof base["kind"] === "string" ? base["kind"] : ""
  if (baseKind !== "now" && baseKind !== "startOf") {
    throw new Error(
      `\`${ref}<>\` measures from a point in time, so its base must be \`Now\` or ` +
        `\`StartOf<unit>\`. A column or a claim depends on the row or the caller and ` +
        `cannot be offset.`,
    )
  }

  const intervalNode = args[1]!
  if (!ts.isTypeLiteralNode(intervalNode)) {
    throw new Error(
      `\`${ref}<>\` takes the interval as an object, as in \`{ days: 30, hours: 9 }\`.`,
    )
  }

  const opposite = ref === "After" ? "Before" : "After"
  const interval: Record<string, number> = {}

  for (const member of intervalNode.members) {
    if (!ts.isPropertySignature(member) || !member.name || !member.type) {
      throw new Error(`\`${ref}<>\` interval members must be \`unit: amount\` pairs.`)
    }
    const unit = member.name.getText(sourceFile).replace(/["']/g, "")
    if (!isTimeUnit(unit)) {
      throw new Error(
        `\`${unit}\` is not a unit of time. Use one of: ${TIME_UNITS.join(", ")} (plural).`,
      )
    }

    const amountNode = member.type
    // A negative literal is a prefix-unary expression, not a numeric literal, so it has
    // to be recognised separately or it is refused for the wrong reason and the message
    // misses the real advice.
    if (
      ts.isLiteralTypeNode(amountNode) &&
      ts.isPrefixUnaryExpression(amountNode.literal) &&
      amountNode.literal.operator === ts.SyntaxKind.MinusToken
    ) {
      throw new Error(
        `\`${ref}<>\` does not take a negative amount. For the other direction use ` +
          `\`${opposite}<>\`, which reads correctly instead of relying on a double negative.`,
      )
    }
    if (!ts.isLiteralTypeNode(amountNode) || !ts.isNumericLiteral(amountNode.literal)) {
      throw new Error(`\`${unit}\` needs a number literal amount, as in \`{ ${unit}: 30 }\`.`)
    }
    const amount = Number(amountNode.literal.text)
    if (!Number.isInteger(amount)) {
      throw new Error(
        `\`{ ${unit}: ${amount} }\` must be a whole number of units: Postgres intervals ` +
          `take integers, so a fraction would be silently truncated or rejected.`,
      )
    }
    if (unit in interval) {
      throw new Error(`\`${ref}<>\` names \`${unit}\` twice; give each unit once.`)
    }
    interval[unit] = amount
  }

  // An all-zero interval means the base unchanged, which is never what an author wrote.
  // The engine refuses it too, but saying so here names the operand at the point it was
  // written rather than at push.
  if (Object.values(interval).every((amount) => amount === 0)) {
    throw new Error(
      `\`${ref}<>\` was given an empty interval, which means the base unchanged. ` +
        `Give at least one non-zero unit, as in \`{ days: 30 }\`.`,
    )
  }

  return { kind: ref === "After" ? "after" : "before", base, interval }
}

/**
 * `Ago<30, "days">` / `FromNow<7, "days">`.
 *
 * The amount and unit are validated here and the interval is re-assembled from the
 * parsed integer and the matched keyword, so no author-supplied text reaches
 * Postgres. That is what keeps this from being a small escape hatch: a permissive
 * `"30 days"` string would be raw SQL by another name.
 */
function parseDurationOperand(
  ref: "Ago" | "FromNow",
  args: readonly ts.TypeNode[],
  sourceFile: ts.SourceFile,
): Record<string, unknown> {
  if (args.length !== 2) {
    throw new Error(`\`${ref}<>\` takes an amount and a unit, as in \`${ref}<30, "days">\`.`)
  }

  const amountNode = args[0]!
  const opposite = ref === "Ago" ? "FromNow" : "Ago"

  // A negative literal is a prefix-unary expression in the TypeScript AST, not a
  // numeric literal, so it has to be recognised separately, otherwise `Ago<-5, …>`
  // is refused for the wrong reason and the message misses the real advice.
  if (
    ts.isLiteralTypeNode(amountNode) &&
    ts.isPrefixUnaryExpression(amountNode.literal) &&
    amountNode.literal.operator === ts.SyntaxKind.MinusToken
  ) {
    throw new Error(
      `\`${ref}<>\` does not take a negative amount. For the other direction use ` +
        `\`${opposite}<>\`, which reads correctly instead of relying on a double negative.`,
    )
  }

  if (!ts.isLiteralTypeNode(amountNode) || !ts.isNumericLiteral(amountNode.literal)) {
    throw new Error(`\`${ref}<>\` needs a number literal amount, as in \`${ref}<30, "days">\`.`)
  }
  const amount = Number(amountNode.literal.text)
  if (!Number.isInteger(amount)) {
    throw new Error(
      `\`${ref}<${amount}, …>\` must be a whole number of units, Postgres intervals ` +
        `take integers, so a fraction would be silently truncated or rejected.`,
    )
  }

  const unit = stringLiteralArg(args[1], ref, "unit")
  if (!isTimeUnit(unit)) {
    throw new Error(
      `\`${ref}<${amount}, "${unit}">\` is not a valid unit. Use one of: ` +
        `${TIME_UNITS.join(", ")} (plural).`,
    )
  }

  void sourceFile
  return { kind: ref === "Ago" ? "ago" : "fromNow", amount, unit }
}

/** A string, number or boolean literal as its plain JS value. */
function literalFromNode(
  node: ts.TypeNode,
  sourceFile: ts.SourceFile,
): string | number | boolean {
  if (ts.isLiteralTypeNode(node)) {
    const literal = node.literal
    if (ts.isStringLiteral(literal)) return literal.text
    if (ts.isNumericLiteral(literal)) return Number(literal.text)
    if (literal.kind === ts.SyntaxKind.TrueKeyword) return true
    if (literal.kind === ts.SyntaxKind.FalseKeyword) return false
  }
  throw new Error(
    `\`${ownerText(node, sourceFile)}\` is not a string, number or boolean literal.`,
  )
}

function stringLiteralArg(
  node: ts.TypeNode | undefined,
  owner: string,
  what: string,
): string {
  if (!node || !ts.isLiteralTypeNode(node) || !ts.isStringLiteral(node.literal)) {
    throw new Error(`\`${owner}<>\` needs a ${what} as a string literal.`)
  }
  const value = node.literal.text.trim()
  // Rendered as a SQL identifier, so refuse anything that is not one.
  if (!isSqlIdentifier(value)) {
    throw new Error(`"${value}" is not a valid ${what}.`)
  }
  return value
}

/** `Folder<N>`'s N: a whole number from 1, as Postgres arrays count. */
function folderIndexArg(arg: ts.TypeNode | undefined): number {
  if (arg !== undefined && ts.isLiteralTypeNode(arg) && ts.isNumericLiteral(arg.literal)) {
    const index = Number(arg.literal.text)
    if (Number.isSafeInteger(index) && index >= 1) return index
  }
  throw new Error(
    "`Folder<>` takes the folder's position as a whole number from 1, as in `Folder<1>` for the " +
      "first folder of the object's path.",
  )
}

/**
 * One side of a comparison.
 *
 * A bare string literal is a **column** on the model the rule is attached to.
 * That is the common case by a wide margin, and making it the default keeps
 * `Eq<"author_id", AuthUid>` readable; a constant is written `Literal<"x">` so the
 * two can never be confused. Numbers and booleans are unambiguous, so they are
 * taken as constants directly.
 */
function parseAccessOperand(
  typeNode: ts.TypeNode,
  sourceFile: ts.SourceFile,
): Record<string, unknown> {
  if (ts.isLiteralTypeNode(typeNode)) {
    const literal = typeNode.literal
    if (ts.isStringLiteral(literal)) {
      const name = literal.text.trim()
      if (name === "") {
        throw new Error("An empty column name is not a valid operand.")
      }
      // Rendered into SQL as an identifier, so refuse anything that is not one
      // rather than letting it through to the policy.
      if (!isSqlIdentifier(name)) {
        throw new Error(
          `"${name}" is not a valid column name. Use \`Literal<"${name}">\` for a ` +
            `constant, or quote a real column.`,
        )
      }
      return { kind: "column", name }
    }
    if (ts.isNumericLiteral(literal)) {
      return { kind: "literal", value: Number(literal.text) }
    }
    if (literal.kind === ts.SyntaxKind.TrueKeyword) return { kind: "literal", value: true }
    if (literal.kind === ts.SyntaxKind.FalseKeyword) return { kind: "literal", value: false }
  }

  if (ts.isTypeReferenceNode(typeNode) && !ts.isQualifiedName(typeNode.typeName)) {
    const ref = ownerText(typeNode.typeName, sourceFile)
    const operandArgs = typeNode.typeArguments ?? []
    switch (ref) {
      case "Length":
      case "ItemCount": {
        const column = stringLiteralArg(operandArgs[0], ref, "column")
        if (!isSqlIdentifier(column)) {
          throw new Error(`\`${ref}<"${column}">\` does not name a valid column.`)
        }
        return { kind: ref === "Length" ? "length" : "itemCount", column }
      }
      case "Folder":
        return { kind: "folder", index: folderIndexArg(operandArgs[0]) }
      case "Param":
        return parseParamOperand(operandArgs)
      case "AuthUid":
        return { kind: "authUid" }
      case "AuthRole":
        return { kind: "authRole" }
      case "Now":
        return { kind: "now" }
      case "StartOf": {
        const unit = stringLiteralArg(operandArgs[0], "StartOf", "unit")
        if (!isTruncUnit(unit)) {
          throw new Error(
            `\`StartOf<"${unit}">\` is not a valid granularity. Use one of: ` +
              `${TRUNC_UNITS.join(", ")}.`,
          )
        }
        return { kind: "startOf", unit }
      }
      case "Ago":
      case "FromNow":
        return parseDurationOperand(ref, operandArgs, sourceFile)
      case "After":
      case "Before":
        return parseOffsetOperand(ref, operandArgs, sourceFile)
      case "Claim": {
        const pathArg = typeNode.typeArguments?.[0]
        if (!pathArg || !ts.isLiteralTypeNode(pathArg) || !ts.isStringLiteral(pathArg.literal)) {
          throw new Error('`Claim<>` takes a dotted path literal, as in `Claim<"app_metadata.tier">`.')
        }
        const path = pathArg.literal.text.trim()
        // The path is split on dots to walk the claims object, so an empty
        // segment would silently look up a key that cannot exist.
        if (path === "" || path.split(".").some((segment) => segment.trim() === "")) {
          throw new Error(
            `\`Claim<"${path}">\` is not a valid claim path, use dotted segments, ` +
              `as in \`Claim<"app_metadata.tier">\`.`,
          )
        }
        return { kind: "claim", path }
      }
      case "Literal": {
        const valueArg = typeNode.typeArguments?.[0]
        if (!valueArg || !ts.isLiteralTypeNode(valueArg)) {
          throw new Error('`Literal<>` takes a string, number or boolean, as in `Literal<"published">`.')
        }
        const literal = valueArg.literal
        if (ts.isStringLiteral(literal)) return { kind: "literal", value: literal.text }
        if (ts.isNumericLiteral(literal)) return { kind: "literal", value: Number(literal.text) }
        if (literal.kind === ts.SyntaxKind.TrueKeyword) return { kind: "literal", value: true }
        if (literal.kind === ts.SyntaxKind.FalseKeyword) return { kind: "literal", value: false }
        throw new Error('`Literal<>` takes a string, number or boolean.')
      }
    }
  }

  throw new Error(
    `\`${ownerText(typeNode, sourceFile)}\` is not a valid operand. Use a column name ` +
      `("author_id"), AuthUid, AuthRole, Claim<"path">, Folder<N> or Literal<value>.`,
  )
}

interface ParsedRelationOptions {
  required?: boolean
  onDelete?: string
  onUpdate?: string
  through?: string
  columns?: string[]
  inheritFrom?: string
}

/** `columns` is the holder's to say: HasMany, HasOne and ManyToMany keep the link on the other side (V5). */
function refuseColumns(opts: ParsedRelationOptions, model: string | undefined, field: string): void {
  if (opts.columns === undefined) return
  throw new Error(
    `Model '${model ?? "?"}': field '${field}' sets columns, which only RelatedTo takes. ` +
      "The columns are on the model that holds the link.",
  )
}

/** `inheritFrom` fills the link, which only the model that holds it has. */
function refuseInheritFrom(opts: ParsedRelationOptions, model: string | undefined, field: string): void {
  if (opts.inheritFrom === undefined) return
  throw new Error(
    `Model '${model ?? "?"}': field '${field}' sets inheritFrom, which only RelatedTo takes. ` +
      "The link is on the model that holds it.",
  )
}

/** `Immutable` holds a column still, and these relations have no column of their own. */
function refuseImmutable(immutable: boolean, model: string | undefined, field: string, kind: string): void {
  if (!immutable) return
  throw new Error(
    `Model '${model ?? "?"}': field '${field}' is Immutable, but a ${kind} field has no column of its own to hold still. ` +
      "Put Immutable on the RelatedTo that holds the link.",
  )
}

/** A generated column is computed by the database and refuses every write, so holding it still says nothing. */
function refuseImmutableGenerated(parsed: ParsedField, model: string | undefined, field: string): void {
  if (parsed.kernel.generated === undefined) return
  throw new Error(
    `Model '${model ?? "?"}': field '${field}' is Immutable, but a generated column is computed by the database and is never written. ` +
      "Drop Immutable.",
  )
}

/** What only a `RelatedTo` can say, refused on the relations that keep the link on the other model. */
function refuseOwnerOnly(
  opts: ParsedRelationOptions,
  immutable: boolean,
  model: string | undefined,
  field: string,
  kind: string,
): void {
  refuseColumns(opts, model, field)
  refuseInheritFrom(opts, model, field)
  refuseImmutable(immutable, model, field, kind)
}

/**
 * A `RelatedTo`: a link column per target key field, named after the field (two relations to the same
 * model need distinct columns). `target` must match `ModelAst.name` to satisfy validator resolution.
 *
 * `PrimaryKey<RelatedTo<T>>` makes the link the row's own key, which is how a detail row shares its
 * parent's id: the column is named after the field, so `id` stays `id`, and it dies with the parent.
 * `inheritFrom` fills the link from another relation on insert, and holds it still afterwards.
 */
function belongsToField(
  fieldName: string,
  target: string,
  opts: ParsedRelationOptions,
  flags: { primaryKey: boolean; immutable: boolean; editorReadOnly: boolean },
): FieldAstV2 {
  return emitField({
    kind: "relation",
    kernel: {
      cardinality: "belongsTo",
      target,
      ...relationOptionsKernel(opts),
      ...(flags.primaryKey && { primaryKey: true, required: true, onDelete: opts.onDelete ?? "cascade" }),
    },
    db: {
      foreignKey: flags.primaryKey ? fieldName : relationForeignKeyFromField(fieldName),
      ...(opts.columns !== undefined && { foreignKeys: opts.columns }),
      ...(opts.inheritFrom !== undefined && { inheritFrom: opts.inheritFrom }),
      ...((flags.immutable || opts.inheritFrom !== undefined) && { immutable: true as const }),
    },
    platform: flags.editorReadOnly ? { readOnly: true } : {},
  })
}

function parseRelationOptions(
  optsArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): ParsedRelationOptions {
  const out: ParsedRelationOptions = {}
  if (!optsArg || !ts.isTypeLiteralNode(optsArg)) return out

  for (const member of optsArg.members) {
    if (!ts.isPropertySignature(member) || !member.name || !member.type) continue
    const key = getPropertyName(member.name)
    if (!key) continue

    if (key === "required" && isBooleanLiteralType(member.type, true)) {
      out.required = true
      continue
    }

    if (key === "columns") {
      const names = stringTuple(member.type)
      if (names !== null) out.columns = names
      continue
    }

    if (key === "onDelete" || key === "onUpdate" || key === "through" || key === "inheritFrom") {
      const text = literalStringType(member.type)
      if (text !== null) out[key] = text
    }
  }

  return out
}

function relationOptionsKernel(
  opts: ParsedRelationOptions,
): Pick<KernelFieldFacts, "required" | "onDelete" | "onUpdate" | "through"> {
  return {
    ...(opts.required === true && { required: true }),
    ...(opts.onDelete !== undefined && { onDelete: opts.onDelete }),
    ...(opts.onUpdate !== undefined && { onUpdate: opts.onUpdate }),
    ...(opts.through !== undefined && { through: opts.through }),
  }
}

function parseNumericTypeArg(typeArg: ts.TypeNode | undefined, sourceFile: ts.SourceFile): number | undefined {
  if (!typeArg) return undefined
  if (ts.isLiteralTypeNode(typeArg) && ts.isNumericLiteral(typeArg.literal)) {
    const value = Number(typeArg.literal.text)
    return Number.isFinite(value) ? value : undefined
  }
  if (ts.isLiteralTypeNode(typeArg) && ts.isStringLiteral(typeArg.literal)) {
    const value = Number(typeArg.literal.text)
    return Number.isFinite(value) ? value : undefined
  }
  const raw = typeArg.getText(sourceFile).trim()
  const value = Number(raw)
  return Number.isFinite(value) ? value : undefined
}

function mergeCheckConstraint(existing: string | undefined, next: string): string {
  if (!existing) return next
  return `(${existing}) AND (${next})`
}

function relationTargetFromTypeArg(typeArg: ts.TypeNode | undefined, sourceFile: ts.SourceFile): string {
  if (!typeArg) return "unknown"
  const raw = typeArg.getText(sourceFile).replace(/\s/g, "")
  if (raw === "SupatypeAuthUser") return "supatype:user"
  return raw.replace(/\W/g, "")
}

function toSnakeCase(s: string): string {
  return s.replace(/([A-Z])/g, "_$1").replace(/^_/, "").toLowerCase()
}

function relationForeignKeyFromField(fieldName: string): string {
  const snake = fieldName
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
  const base = snake.replace(/_id$/i, "")
  return `${base}_id`
}

/** Resolve `Rules["read"]` to the rule type declared for that member. */
function resolveIndexedAccessRule(
  node: ts.IndexedAccessTypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
): ts.TypeNode | undefined {
  const literal = resolveAccessLiteral(node.objectType, sourceFile, resolveCtx)
  if (!literal) return undefined
  if (!ts.isLiteralTypeNode(node.indexType) || !ts.isStringLiteral(node.indexType.literal)) {
    return undefined
  }
  const key = node.indexType.literal.text
  for (const member of literal.members) {
    if (ts.isPropertySignature(member) && getPropertyName(member.name) === key) {
      return member.type
    }
  }
  return undefined
}

// ─── mcp declaration (app MCP, plan 3.2) ─────────────────────────────────────

/** A tuple type's members, each read with `read`, or null when it is no tuple or one cannot be read. */
function readTuple<T extends string | number | boolean>(node: ts.TypeNode, read: (type: ts.TypeNode) => T | null): T[] | null {
  const tuple = ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword ? node.type : node
  if (!ts.isTupleTypeNode(tuple)) return null
  const values = tuple.elements.map((el) => read(ts.isNamedTupleMember(el) ? el.type : el))
  return values.every((value): value is T => value !== null) ? values : null
}

/** The members of a tuple type that are all string literals, else null. */
const stringTuple = (node: ts.TypeNode): string[] | null => readTuple(node, literalStringType)

/** `fields: { only, describe }` of an `mcp` block, as written, and the settings in it that could not be read. */
function parseMcpFields(node: ts.TypeNode): ParsedModelMcp {
  const fields: NonNullable<ParsedModelMcp["fields"]> = {}
  const unreadable: string[] = []
  if (!ts.isTypeLiteralNode(node)) return { unreadable: ["fields"] }
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    const only = key === "only" ? stringTuple(member.type) : null
    if (only !== null) fields.only = only
    else if (key === "describe" && ts.isTypeLiteralNode(member.type)) fields.describe = describedFields(member.type)
    else if (key === "only" || key === "describe") unreadable.push(`fields.${key}`)
  }
  return { fields, ...(unreadable.length > 0 && { unreadable }) }
}

/** The string-literal entries of a `describe: { field: "text" }` object. */
function describedFields(node: ts.TypeLiteralNode): Record<string, string> {
  const described: Record<string, string> = {}
  for (const member of node.members) {
    const name = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    const text = ts.isPropertySignature(member) ? literalStringType(member.type) : null
    if (name !== null && text !== null) described[name] = text
  }
  return described
}

/** The value of a number literal type, `-1` included, else null. */
function numberLiteralType(node: ts.TypeNode | undefined): number | null {
  if (node === undefined || !ts.isLiteralTypeNode(node)) return null
  const literal = node.literal
  if (ts.isNumericLiteral(literal)) return Number(literal.text)
  const negated = ts.isPrefixUnaryExpression(literal) && literal.operator === ts.SyntaxKind.MinusToken
  return negated && ts.isNumericLiteral(literal.operand) ? -Number(literal.operand.text) : null
}

/** One member of a `children.<field>` entry: its setting, null when it could not be read, undefined when it is not a setting. */
function readChildMember(key: string | null, type: ts.TypeNode): ParsedMcpChild | null | undefined {
  switch (key) {
    case "ops": {
      const ops = stringTuple(type)
      return ops === null ? null : { ops }
    }
    case "max": {
      const max = numberLiteralType(type)
      return max === null ? null : { max }
    }
    case "via": {
      const via = literalStringType(type)
      return via === null ? null : { via }
    }
    default:
      return undefined
  }
}

/** One `children.<field>` entry as written: its `ops`, `max` and `via`, and the settings in it that could not be read. */
function parseMcpChild(field: string, node: ts.TypeNode): { child?: ParsedMcpChild; unreadable: string[] } {
  if (!ts.isTypeLiteralNode(node)) return { unreadable: [`children.${field}`] }
  const child: ParsedMcpChild = {}
  const unreadable: string[] = []
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    const key = getPropertyName(member.name)
    const read = readChildMember(key, member.type)
    if (read === null) unreadable.push(`children.${field}.${key}`)
    else if (read !== undefined) Object.assign(child, read)
  }
  return { child, unreadable }
}

/** `children: { field: { ops, max, via } }`, on the model or in its `mcp` block, as written. */
function parseChildren(node: ts.TypeNode): ParsedModelChildren {
  if (!ts.isTypeLiteralNode(node)) return { unreadable: ["children"] }
  const children: Record<string, ParsedMcpChild> = {}
  const unreadable: string[] = []
  for (const member of node.members) {
    const field = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    if (field === null || !ts.isPropertySignature(member) || !member.type) continue
    const parsed = parseMcpChild(field, member.type)
    if (parsed.child !== undefined) children[field] = parsed.child
    unreadable.push(...parsed.unreadable)
  }
  return { children, ...(unreadable.length > 0 && { unreadable }) }
}

/** One member of an `mcp` block as written, or the name of the setting when it could not be read. */
function readMcpMember(key: string, type: ts.TypeNode): ParsedModelMcp {
  const text = literalStringType(type)
  const unreadable = (): ParsedModelMcp => ({ unreadable: [key] })
  switch (key) {
    case "description":
      return text === null ? unreadable() : { description: text }
    case "toolPrefix":
      return text === null ? unreadable() : { toolPrefix: text }
    case "expose": {
      const expose = stringTuple(type)
      return expose === null ? unreadable() : { expose }
    }
    case "fields":
      return parseMcpFields(type)
    case "confirmDelete":
      return isBooleanLiteralType(type, false) ? { confirmDelete: false } : unreadable()
    case "upsertKey":
      return text === null ? unreadable() : { upsertKey: text }
    case "children":
      return isBooleanLiteralType(type, true) ? { children: true } : parseChildren(type)
    default:
      return {}
  }
}

/** `children: { ... }` off a model's meta argument, as written. Absent when the model has none. */
function parseModelChildren(metaArg: ts.TypeNode | undefined): ParsedModelChildren | undefined {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return undefined
  const prop = metaArg.members.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "children")
  if (!prop || !ts.isPropertySignature(prop) || !prop.type) return undefined
  return parseChildren(prop.type)
}

/** Two parts of one `mcp` block, the later setting winning and the unreadable ones of both kept. */
function mergeMcpParts(into: ParsedModelMcp, part: ParsedModelMcp): ParsedModelMcp {
  const unreadable = [...(into.unreadable ?? []), ...(part.unreadable ?? [])]
  return { ...into, ...part, ...(unreadable.length > 0 && { unreadable }) }
}

/**
 * Parse `mcp: { ... }` off a model's meta argument, as written. A setting that is there but cannot
 * be read is recorded rather than dropped, so `assertMcpIsServable` can refuse it naming the model:
 * a dropped `fields.only` would expose every field. Absent when the model has no block.
 */
function parseModelMcp(metaArg: ts.TypeNode | undefined): ParsedModelMcp | undefined {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return undefined
  const prop = metaArg.members.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "mcp")
  if (!prop || !ts.isPropertySignature(prop) || !prop.type || !ts.isTypeLiteralNode(prop.type)) return undefined
  let parsed: ParsedModelMcp = {}
  for (const member of prop.type.members) {
    const key = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    if (key === null || !ts.isPropertySignature(member) || !member.type) continue
    parsed = mergeMcpParts(parsed, readMcpMember(key, member.type))
  }
  return parsed
}

// ─── source declaration (generic integrations, build contract 1.2) ──────────

/** A type that is not a literal, with the key it sits under, which is what the author needs to find it. */
function unreadableSourceKey(model: string, path: string): Error {
  return new Error(
    `Model "${model}": \`${path}\` cannot be read. A \`source\` is read as written, so every value in it must be a ` +
      `string, number or boolean literal, a tuple of them, or an object of them; a type name or an expression is not read.`,
  )
}

/** One scalar literal type as its value, or undefined when the node is not one. */
function scalarLiteralOf(node: ts.TypeNode): string | number | boolean | undefined {
  const text = literalStringType(node)
  if (text !== null) return text
  const number = numberLiteralType(node)
  if (number !== null) return number
  if (isBooleanLiteralType(node, true)) return true
  return isBooleanLiteralType(node, false) ? false : undefined
}

/** The object a type literal writes, each member read under its own path. */
function sourceObjectOf(node: ts.TypeLiteralNode, path: string, model: string): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const member of node.members) {
    const key = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    if (key === null || !ts.isPropertySignature(member) || !member.type) throw unreadableSourceKey(model, path)
    out[key] = sourceValueOf(member.type, `${path}.${key}`, model)
  }
  return out
}

/** A literal type as the JSON value it writes. Anything else throws, naming `path`. */
function sourceValueOf(node: ts.TypeNode, path: string, model: string): unknown {
  if (ts.isParenthesizedTypeNode(node)) return sourceValueOf(node.type, path, model)
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword) return sourceValueOf(node.type, path, model)
  if (ts.isTupleTypeNode(node)) {
    return node.elements.map((el, at) => sourceValueOf(ts.isNamedTupleMember(el) ? el.type : el, `${path}[${at}]`, model))
  }
  if (ts.isTypeLiteralNode(node)) return sourceObjectOf(node, path, model)
  const scalar = scalarLiteralOf(node)
  if (scalar === undefined) throw unreadableSourceKey(model, path)
  return scalar
}

/**
 * Parse `source: { ... }` off a model's meta argument, as written. A key the reader cannot read, or
 * one it does not know, fails the push naming the model and the key; it is never skipped (decision 3).
 * Absent when the model has no block.
 */
function parseModelSource(metaArg: ts.TypeNode | undefined, model: string): Record<string, unknown> | undefined {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return undefined
  const prop = metaArg.members.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "source")
  if (!prop || !ts.isPropertySignature(prop)) return undefined
  if (!prop.type) throw unreadableSourceKey(model, "source")
  return assertSourceShape(sourceValueOf(prop.type, "source", model), model)
}

// ─── custom MCP tools (app MCP phase 3, spec 4.1) ────────────────────────────

/** The text of a string-like literal type, and whether it was a template holding a placeholder. */
function toolText(node: ts.TypeNode | undefined): { text: string; placeholder: boolean } | null {
  if (node === undefined) return null
  if (ts.isLiteralTypeNode(node) && (ts.isStringLiteral(node.literal) || ts.isNoSubstitutionTemplateLiteral(node.literal))) {
    return { text: node.literal.text, placeholder: false }
  }
  if (ts.isTemplateLiteralTypeNode(node)) return { text: node.getText(), placeholder: true }
  return null
}

/** Union members other than `undefined`, and whether `undefined` was one of them. */
function withoutUndefined(node: ts.UnionTypeNode): { members: ts.TypeNode[]; hadUndefined: boolean } {
  const members = node.types.filter((member) => member.kind !== ts.SyntaxKind.UndefinedKeyword)
  return { members, hadUndefined: members.length !== node.types.length }
}

/** A union of literals as one input type: string literals or number literals as an enum, `true | false` as a boolean. */
function parseLiteralUnion(members: readonly ts.TypeNode[]): ParsedInputType {
  const literals = members.map((member) => (ts.isLiteralTypeNode(member) ? member.literal : undefined))
  const strings = literals.map((literal) => (literal !== undefined && ts.isStringLiteral(literal) ? literal.text : null))
  if (strings.every((value): value is string => value !== null)) return { kind: "enum", values: strings }
  const numbers = literals.map((literal) => (literal !== undefined && ts.isNumericLiteral(literal) ? Number(literal.text) : null))
  if (numbers.every((value): value is number => value !== null)) return { kind: "enum", values: numbers }
  const bools = literals.map((literal) => literal?.kind)
  if (bools.every((kind) => kind === ts.SyntaxKind.TrueKeyword || kind === ts.SyntaxKind.FalseKeyword)) return { kind: "boolean" }
  return { kind: "unsupported" }
}

/** One input property's type as written: only what a JSON value can be reads, anything else is `unsupported`. */
function parseToolInputType(node: ts.TypeNode): ParsedInputType {
  if (ts.isParenthesizedTypeNode(node)) return parseToolInputType(node.type)
  if (ts.isTypeOperatorNode(node) && node.operator === ts.SyntaxKind.ReadonlyKeyword) return parseToolInputType(node.type)
  if (node.kind === ts.SyntaxKind.StringKeyword) return { kind: "string" }
  if (node.kind === ts.SyntaxKind.NumberKeyword) return { kind: "number" }
  if (node.kind === ts.SyntaxKind.BooleanKeyword) return { kind: "boolean" }
  if (ts.isLiteralTypeNode(node)) return parseLiteralUnion([node])
  if (ts.isUnionTypeNode(node)) {
    const { members } = withoutUndefined(node)
    const only = members.length === 1 ? members[0] : undefined
    return only !== undefined ? parseToolInputType(only) : parseLiteralUnion(members)
  }
  if (ts.isArrayTypeNode(node)) return { kind: "list", item: parseToolInputType(node.elementType) }
  const [elementArg, ...extraArgs] = ts.isTypeReferenceNode(node) ? (node.typeArguments ?? []) : []
  if (ts.isTypeReferenceNode(node) && /^(Readonly)?Array$/.test(node.typeName.getText()) && elementArg !== undefined && extraArgs.length === 0) {
    return { kind: "list", item: parseToolInputType(elementArg) }
  }
  if (ts.isTypeLiteralNode(node)) return { kind: "object", fields: parseToolInputFields(node) }
  return { kind: "unsupported" }
}

/** The properties of an input object type, each with whether it is optional (`?` or `| undefined`). */
function parseToolInputFields(node: ts.TypeLiteralNode): ParsedInputField[] {
  return node.members.flatMap((member) => {
    const name = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    if (name === null || !ts.isPropertySignature(member) || member.type === undefined) return []
    const undefinedMember = ts.isUnionTypeNode(member.type) && withoutUndefined(member.type).hadUndefined
    return [{ name, optional: member.questionToken !== undefined || undefinedMember, type: parseToolInputType(member.type) }]
  })
}

/** A `{ key: "text" }` type literal as a record of its string-literal entries. */
function parseStringRecord(node: ts.TypeNode): Record<string, string> | undefined {
  if (!ts.isTypeLiteralNode(node)) return undefined
  const record: Record<string, string> = {}
  for (const member of node.members) {
    const name = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    const text = ts.isPropertySignature(member) ? literalStringType(member.type) : null
    if (name === null || text === null) return undefined
    record[name] = text
  }
  return record
}

/** One member of a `McpTool<{ ... }>` as written, merged into `tool`; a setting that cannot be read is recorded. */
function readMcpToolMember(
  tool: ParsedMcpTool,
  key: string,
  type: ts.TypeNode,
  sourceFile: ts.SourceFile,
  resolveCtx: ResolveContext,
): void {
  const text = literalStringType(type)
  const unreadable = (): void => {
    tool.unreadable.push(key)
  }
  switch (key) {
    case "name":
      return text === null ? unreadable() : void (tool.name = text)
    case "description":
      return text === null ? unreadable() : void (tool.description = text)
    case "function":
      return text === null ? unreadable() : void (tool.function = text)
    case "sqlFile":
      return text === null ? unreadable() : void (tool.sqlFile = text)
    case "sql": {
      const sql = toolText(type)
      if (sql === null) return unreadable()
      tool.sql = sql.text
      if (sql.placeholder) tool.sqlPlaceholder = true
      return
    }
    case "readOnly":
      if (isBooleanLiteralType(type, true)) tool.readOnly = true
      else if (isBooleanLiteralType(type, false)) tool.readOnly = false
      return
    case "destructive":
      if (isBooleanLiteralType(type, true)) tool.destructive = true
      else if (isBooleanLiteralType(type, false)) tool.destructive = false
      return
    case "confirm":
      return isBooleanLiteralType(type, false) ? void (tool.confirm = false) : unreadable()
    case "maxOutputBytes": {
      const bytes = parseNumericTypeArg(type, sourceFile)
      return bytes === undefined ? unreadable() : void (tool.maxOutputBytes = bytes)
    }
    case "input":
      return ts.isTypeLiteralNode(type) ? void (tool.input = parseToolInputFields(type)) : unreadable()
    case "describe": {
      const described = parseStringRecord(type)
      return described === undefined ? unreadable() : void (tool.describe = described)
    }
    case "inputTypes": {
      const types = parseStringRecord(type)
      return types === undefined ? unreadable() : void (tool.inputTypes = types)
    }
    case "access":
      return void (tool.access = parseAccessRule(type, sourceFile, resolveCtx))
    default:
      return
  }
}

/** Every exported `McpTool<{ ... }>` type alias of one file, in declaration order. */
function collectMcpTools(sourceFile: ts.SourceFile, resolveCtx: ResolveContext): ParsedMcpTool[] {
  const tools: ParsedMcpTool[] = []
  for (const stmt of sourceFile.statements) {
    if (!ts.isTypeAliasDeclaration(stmt) || !hasExportModifier(stmt)) continue
    if (!ts.isTypeReferenceNode(stmt.type) || stmt.type.typeName.getText(sourceFile) !== "McpTool") continue
    const tool: ParsedMcpTool = { alias: stmt.name.text, unreadable: [] }
    const literal = stmt.type.typeArguments?.[0]
    if (literal === undefined || !ts.isTypeLiteralNode(literal)) {
      throw new Error(`McpTool "${stmt.name.text}": declare it as a literal, as in McpTool<{ name: "...", ... }>, so what the agent sees is exactly what you declared`)
    }
    for (const member of literal.members) {
      const key = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
      if (key !== null && ts.isPropertySignature(member) && member.type !== undefined) {
        readMcpToolMember(tool, key, member.type, sourceFile, resolveCtx)
      }
    }
    tools.push(tool)
  }
  return tools
}

// ─── cache declaration (P8, plan §13) ────────────────────────────────────────

/** The parsed `cache` block. Absent entirely when the model declared none. */
export interface ParsedModelCache {
  enabled?: boolean
  maxTtl?: number
  public?: boolean
  rows?: boolean
}

/**
 * Parse `cache: { ... }` off a model's meta argument.
 *
 * Shaped like `parseModelHooks`, and travelling the same way: onto the route manifest beside
 * `hooks`, not into `annotations.platform`. The schema engine re-serialises its own parsed AST
 * (`serde_json::to_value(&ast)`), and `PlatformModelAnnotations` carries only `access` and
 * `search_fields` with no catch-all, so a key placed there is silently dropped on the way to the
 * server rather than riding through. Verified rather than assumed; see plan §13.1.
 */
function parseModelCache(
  metaArg: ts.TypeNode | undefined,
  sourceFile: ts.SourceFile,
): ParsedModelCache | undefined {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return undefined

  const prop = metaArg.members.find(
    (member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "cache",
  )
  if (!prop || !ts.isPropertySignature(prop) || !prop.type) return undefined
  if (!ts.isTypeLiteralNode(prop.type)) return undefined

  const parsed: ParsedModelCache = {}
  for (const member of prop.type.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue
    switch (getPropertyName(member.name)) {
      case "enabled":
        if (isBooleanLiteralType(member.type, true)) parsed.enabled = true
        else if (isBooleanLiteralType(member.type, false)) parsed.enabled = false
        break
      case "public":
        if (isBooleanLiteralType(member.type, true)) parsed.public = true
        else if (isBooleanLiteralType(member.type, false)) parsed.public = false
        break
      case "rows":
        if (isBooleanLiteralType(member.type, true)) parsed.rows = true
        else if (isBooleanLiteralType(member.type, false)) parsed.rows = false
        break
      case "maxTtl": {
        const ttl = parseNumericTypeArg(member.type, sourceFile)
        if (ttl !== undefined) parsed.maxTtl = ttl
        break
      }
    }
  }
  // A `cache: {}` with nothing readable in it is not a declaration. Returning an empty object
  // would make the model "declared but permitting nothing", which reads the same as no block at
  // all and would put an empty entry in every manifest.
  return Object.keys(parsed).length > 0 ? parsed : undefined
}

// ─── site declaration (static site rebuilds) ─────────────────────────────────

const isSiteKey = isOneOf(SITE_KEYS)

/** One `site` setting as written, merged into `parsed`; a setting that cannot be read is recorded, never dropped. */
function readSiteMember(parsed: ParsedModelSite, key: string, type: ts.TypeNode): void {
  if (!isSiteKey(key)) {
    parsed.unknown = [...(parsed.unknown ?? []), key]
    return
  }
  const list = key === "rebuild" ? stringTuple(type) : null
  const text = key === "visibleAt" ? literalStringType(type) : null
  if (key === "rebuild" && isBooleanLiteralType(type, true)) parsed.rebuild = true
  else if (list !== null) parsed.rebuild = list
  else if (text !== null) parsed.visibleAt = text
  else parsed.unreadable = [...(parsed.unreadable ?? []), key]
}

/**
 * Parse `site: { ... }` off a model's meta argument, as written; undefined when the model wrote no
 * block. Travels like `cache`: onto the route manifest, since the engine drops platform keys it does
 * not know. A key that is there but cannot be read is recorded so `assertSiteIsServable` can refuse it
 * by name.
 */
function parseModelSite(metaArg: ts.TypeNode | undefined): ParsedModelSite | undefined {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return undefined
  const prop = metaArg.members.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "site")
  if (!prop || !ts.isPropertySignature(prop)) return undefined
  if (!prop.type || !ts.isTypeLiteralNode(prop.type)) return { unreadable: ["site"] }
  const parsed: ParsedModelSite = {}
  for (const member of prop.type.members) {
    const key = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    if (key === null || !ts.isPropertySignature(member)) {
      parsed.unreadable = [...(parsed.unreadable ?? []), member.name === undefined ? "(member)" : member.name.getText()]
      continue
    }
    if (member.type === undefined) parsed.unreadable = [...(parsed.unreadable ?? []), key]
    else readSiteMember(parsed, key, member.type)
  }
  return parsed
}

// ─── webhooks declaration (schema-driven outbound webhooks) ──────────────────────────────────────

function parseWebhookEntry(node: ts.TypeNode): ParsedModelWebhook {
  if (!ts.isTypeLiteralNode(node)) return { unreadable: ["on"] }
  const entry: ParsedModelWebhook = {}
  for (const member of node.members) {
    if (!ts.isPropertySignature(member) || !member.name) {
      entry.unreadable = [...(entry.unreadable ?? []), "(member)"]
      continue
    }
    const key = getPropertyName(member.name)
    if (key === null) {
      entry.unreadable = [...(entry.unreadable ?? []), member.name.getText()]
      continue
    }
    if (key !== "on" && key !== "url" && key !== "secret") {
      entry.unknown = [...(entry.unknown ?? []), key]
      continue
    }
    if (!member.type) {
      entry.unreadable = [...(entry.unreadable ?? []), key]
      continue
    }
    if (key === "on") {
      const events = stringTuple(member.type)
      if (events === null) entry.unreadable = [...(entry.unreadable ?? []), key]
      else entry.on = events
    } else {
      const text = literalStringType(member.type)
      if (text === null) entry.unreadable = [...(entry.unreadable ?? []), key]
      else entry[key] = text
    }
  }
  return entry
}

/** The `key: { name: entry }` block of a model's meta as written. Undefined when the model wrote none. */
function parseNamedBlock<TEntry>(
  metaArg: ts.TypeNode | undefined,
  key: string,
  parseEntry: (node: ts.TypeNode) => TEntry,
): { entries?: Record<string, TEntry>; unreadable?: string[] } | undefined {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return undefined
  const prop = metaArg.members.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === key)
  if (!prop || !ts.isPropertySignature(prop)) return undefined
  if (!prop.type || !ts.isTypeLiteralNode(prop.type)) return { unreadable: [key] }
  const entries: Record<string, TEntry> = {}
  const unreadable: string[] = []
  for (const member of prop.type.members) {
    if (!ts.isPropertySignature(member) || !member.name || !member.type) {
      unreadable.push("(member)")
      continue
    }
    const name = getPropertyName(member.name)
    if (name === null) unreadable.push(member.name.getText())
    else entries[name] = parseEntry(member.type)
  }
  return { entries, ...(unreadable.length > 0 && { unreadable }) }
}

// ─── emails declaration ──────────────────────────────────────────────────────

/** An object type's members, each read with `read`, or null when any part of it cannot be read. */
function readMembers<T>(node: ts.TypeNode, read: (type: ts.TypeNode) => T | null): Record<string, T> | null {
  if (!ts.isTypeLiteralNode(node)) return null
  const out: Array<[string, T]> = []
  for (const member of node.members) {
    const key = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    const value = ts.isPropertySignature(member) && member.type ? read(member.type) : null
    if (key === null || value === null) return null
    out.push([key, value])
  }
  return Object.fromEntries(out)
}

/** `when: { status: "confirmed"; guests: { gt: 10 }; city: { in: ["Leeds", "York"] } }` as written. */
function parseEmailWhen(node: ts.TypeNode, sourceFile: ts.SourceFile): Record<string, ParsedCondition> | null {
  const literal = (type: ts.TypeNode): EmailValue | null => parseDefaultLiteral(type, sourceFile) ?? null
  const check = (type: ts.TypeNode): EmailValue | EmailValue[] | null => literal(type) ?? readTuple(type, literal)
  return readMembers<ParsedCondition>(node, (type) => literal(type) ?? readMembers(type, check))
}

/** Read one setting into `entry`. False when what was written is not what the setting takes. */
function readEmailSetting(entry: ParsedModelEmail, key: EmailKey, node: ts.TypeNode, sourceFile: ts.SourceFile): boolean {
  if (key === "to") {
    const to = literalStringType(node)
    if (to !== null) entry.to = to
    return to !== null
  }
  if (key === "when") {
    const when = parseEmailWhen(node, sourceFile)
    if (when !== null) entry.when = when
    return when !== null
  }
  if (key === "perAddressPerDay") {
    const count = parseDefaultLiteral(node, sourceFile)
    if (isNumber(count)) entry.perAddressPerDay = count
    return isNumber(count)
  }
  const names = stringTuple(node)
  if (names !== null) entry[key] = names
  return names !== null
}

function parseEmailEntry(node: ts.TypeNode, sourceFile: ts.SourceFile): ParsedModelEmail {
  if (!ts.isTypeLiteralNode(node)) return { unreadable: ["on"] }
  const entry: ParsedModelEmail = {}
  const unreadable: string[] = []
  const unknown: string[] = []
  for (const member of node.members) {
    const key = ts.isPropertySignature(member) && member.name ? getPropertyName(member.name) : null
    if (key === null || !ts.isPropertySignature(member)) unreadable.push("(member)")
    else if (!isEmailKey(key)) unknown.push(key)
    else if (!member.type || !readEmailSetting(entry, key, member.type, sourceFile)) unreadable.push(key)
  }
  return { ...entry, ...(unreadable.length > 0 && { unreadable }), ...(unknown.length > 0 && { unknown }) }
}

// ─── erasure declaration (generic integrations, S10) ─────────────────────────

const isErasureKey = isOneOf(ERASURE_KEYS)

/** One `erasure` setting as written, merged into `parsed`; a setting that cannot be read is recorded, never dropped. */
function readErasureMember(parsed: ParsedModelErasure, key: string, type: ts.TypeNode): void {
  if (!isErasureKey(key)) {
    parsed.unknown = [...(parsed.unknown ?? []), key]
    return
  }
  const text = key === "personal" ? null : literalStringType(type)
  const list = key === "personal" ? stringTuple(type) : null
  if (text !== null && key === "tenant") parsed.tenant = text
  else if (text !== null && key === "subject") parsed.subject = text
  else if (text !== null && key === "subjectFallback") parsed.subjectFallback = text
  else if (list !== null) parsed.personal = list
  else parsed.unreadable = [...(parsed.unreadable ?? []), key]
}

/**
 * Parse `erasure: { ... }` off a model's meta argument, as written. Travels like `cache`: onto the
 * route manifest, since the engine drops platform keys it does not know. A key that is there but
 * cannot be read is recorded so `assertErasureIsServable` can refuse it by name.
 */
function parseModelErasure(metaArg: ts.TypeNode | undefined): ParsedModelErasure {
  if (!metaArg || !ts.isTypeLiteralNode(metaArg)) return {}
  const prop = metaArg.members.find((member) => ts.isPropertySignature(member) && getPropertyName(member.name) === "erasure")
  if (!prop || !ts.isPropertySignature(prop)) return {}
  if (!prop.type || !ts.isTypeLiteralNode(prop.type)) return { unreadable: ["erasure"] }
  const parsed: ParsedModelErasure = {}
  for (const member of prop.type.members) {
    const key = ts.isPropertySignature(member) ? getPropertyName(member.name) : null
    if (key === null || !ts.isPropertySignature(member)) {
      parsed.unreadable = [...(parsed.unreadable ?? []), member.name === undefined ? "(member)" : member.name.getText()]
      continue
    }
    if (member.type === undefined) parsed.unreadable = [...(parsed.unreadable ?? []), key]
    else readErasureMember(parsed, key, member.type)
  }
  return parsed
}
