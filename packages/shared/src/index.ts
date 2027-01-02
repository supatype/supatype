/**
 * What the CLI and the self-host control plane must read and decide the same way. Each used to keep
 * its own copy, and the copies drifted: the busy wording was widened for rollback in one and not the
 * other, and a function name the server refuses was deployed by the CLI without a word.
 */
export { ENGINE_BUSY, ENGINE_BUSY_WORDING, engineBusySentence } from "./engine-busy.js"
export {
  CAPABILITIES_TTL_MS,
  capabilitiesCache,
  rememberCapabilities,
  rememberCapabilitiesSync,
  type CapabilitiesCache,
} from "./capabilities-cache.js"
export { FUNCTION_NAME, FUNCTION_NAME_RULE, HOOK_NAME, HOOK_NAME_RULE, isFunctionName, isHookName } from "./function-name.js"
export { FUNCTION_ENTRY_FILE, functionRouteName } from "./function-routes.js"
export { isServedFunction } from "./function-served.js"
export {
  isFunctionDeployBody,
  isFunctionDeployEntry,
  type FunctionDeployBody,
  type FunctionDeployEntry,
} from "./function-deploy.js"
export { FUNCTIONS_WORKER_DRAIN_MS, FUNCTIONS_WORKER_STOP_GRACE_SECONDS, SERVICE_ROLE_ROUTES_FILE } from "./functions-worker.js"
export { isModelKeyColumn, type ModelKeyColumn } from "./link-columns.js"
export { workerLoadsFile } from "./worker-files.js"
export {
  MAX_IDENTIFIER_BYTES,
  keptName,
  makeObjectName,
  utf8ByteLength,
  versionsTableName,
} from "./identifier-names.js"
export { APP_MCP_MAX_OUTPUT_BYTES, APP_MCP_TOOL_WARNING_THRESHOLD, appMcpTools, childRelations, confirmsChildDeletes, modelMcpTools, withArticle } from "./mcp-app-tools.js"
export type { AppMcpTool, NestedRelation, ToolAnnotations, ToolInputSchema, ToolProperty } from "./mcp-app-tools.js"
export { pathInside, resolveInside, toPosixPath } from "./path-inside.js"
export {
  isArrayOf,
  isBoolean,
  isCount,
  isJsonObject,
  isNumber,
  isOneOf,
  isRecordOf,
  isShape,
  isString,
  isUnknown,
  nullable,
  optional,
  parseJsonObject,
  readJson,
  type FromShape,
  type Guard,
  type JsonResponse,
  type Optional,
  type ParsedJsonObject,
} from "./json.js"
export {
  ADAPTER_IMPORT,
  ADAPTER_NAME,
  DEPLOY_MAPS,
  checkDeployMaps,
  HOOK_FILES_FEATURE,
  HOOK_KEEP_FEATURE,
  MIGRATE_SQL_FEATURE,
  isHookDeployAnswer,
  type HookDeployAnswer,
  FLATTENED_ADAPTER_IMPORT,
  CHILD_KINDS,
  CHILD_OPERATIONS,
  childKind,
  MAX_CHILDREN,
  isChild,
  isMcpChild,
  isMcpField,
  applyManifestMaps,
  flattenHookSource,
  isCacheMap,
  isHookDeployBody,
  isHookMap,
  isMcpAppMap,
  isModelMap,
  isMcpTool,
  isScheduleEntry,
  isScheduleMap,
  isFunctionCorsMap,
  isSiteRebuildMap,
  isSiteRebuildTargetMap,
  isWebhookMap,
  EMAIL_CHECKS,
  isEmailCondition,
  isEmailMap,
  isEmailValue,
  isTableMap,
  unflattenHookSource,
  type CacheMap,
  type CheckedDeployMaps,
  type ChildKind,
  type ChildOperation,
  type DeployMapBodyKey,
  type VersionLabels,
  type HookDeployBody,
  type HookMap,
  type ManifestCacheEntry,
  type ManifestHookEntry,
  type ManifestMcpApp,
  type ManifestChild,
  type ManifestMcpChild,
  type ManifestMcpField,
  type ManifestMcpLimits,
  type ManifestMcpModel,
  type ManifestMcpTool,
  type ManifestMcpToolAccess,
  type ManifestMcpToolBacking,
  type ManifestMcpToolSchema,
  type McpAppMap,
  type ManifestModelEntry,
  type ManifestModelField,
  type ManifestMaps,
  type ManifestSchedule,
  type ManifestSecretName,
  type ManifestSiteRebuildEntry,
  type ManifestSiteRebuildTarget,
  type ManifestWebhookEntry,
  type WebhookMap,
  type EmailChecks,
  type EmailCondition,
  type EmailValue,
  type ManifestEmailEntry,
  type EmailMap,
  type ManifestTableEntry,
  type ModelMap,
  type ScheduleMap,
  type FunctionCors,
  type FunctionCorsMap,
  type SiteRebuildMap,
  type SiteRebuildTargetMap,
  type TableMap,
  type AfterHookColumns,
} from "./manifest-maps.js"
export { countOf, humanize, modelLabels, pluralize, singularize, type ModelLabels, type OwnModelLabels } from "./model-labels.js"
export { astModels, isNonEmptyObject, objectAt, primaryKeyColumn, primaryKeyColumns } from "./ast-read.js"
export { columnFieldsOf } from "./engine-columns.js"
export {
  columnNamesOf,
  declaredForeignKeys,
  foreignKeyColumn,
  foreignKeyColumns,
  resolveTableName,
  statedTableName,
  toSnakeCase,
} from "./model-columns.js"
export {
  isFinalSiteRebuild,
  isSiteRebuildListing,
  isSiteRebuildResumed,
  isSiteRebuildRow,
  isSiteRebuildTestResult,
  SITE_REBUILD_FINAL_STATUSES,
  SITE_REBUILD_REASONS,
  SITE_REBUILD_STATUSES,
  siteRebuildChangesSummary,
  siteRebuildTargetWhere,
  type SiteRebuildChange,
  type SiteRebuildListing,
  type SiteRebuildReason,
  type SiteRebuildReportedTarget,
  type SiteRebuildRow,
  type SiteRebuildState,
  type SiteRebuildStatus,
  type SiteRebuildTestResult,
} from "./site-rebuilds.js"
export {
  isFinalSiteBuild,
  isSiteBuildListAnswer,
  isSiteBuildRow,
  SITE_BUILD_FINAL_STATUSES,
  SITE_BUILD_STATUSES,
  type SiteBuildListAnswer,
  type SiteBuildRow,
  type SiteBuildStatus,
} from "./site-builds.js"
export { manifestModels } from "./model-summary.js"
export { backReferences, childEntries, childKindOf, childrenOf, readChild, type ChildDeclaration } from "./model-children.js"
export { DEFAULT_VERSIONS_KEPT, keepsDrafts, resolveVersionsOptions, type VersionsOptions } from "./versions-options.js"
