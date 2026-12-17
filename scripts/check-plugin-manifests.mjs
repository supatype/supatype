#!/usr/bin/env node
/**
 * Validate the plugin manifests that ship with this repository, especially the Antigravity
 * Marketplace manifest and its bundled platform MCP config. The Marketplace rejects bundles with
 * missing or malformed metadata, so catch those mistakes here before validation in Antigravity.
 *
 *   node scripts/check-plugin-manifests.mjs
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const ANTIGRAVITY_SCHEMA = "https://antigravity.google/schemas/v1/plugin.json"
const PLATFORM_MCP_URL = "https://mcp.supatype.com/mcp"
const ANTIGRAVITY_FIELDS = new Set([
  "$schema", "name", "displayName", "description", "version", "disabled", "logo", "suggestedPrompts",
  "skills", "author", "homepage", "repository", "license", "keywords", "extensions",
])
const errors = []

const check = (condition, message) => {
  if (!condition) errors.push(message)
}

const isNonEmptyString = (value) => typeof value === "string" && value.trim().length > 0

const isHttpsUrl = (value) => {
  if (typeof value !== "string") return false
  try {
    return new URL(value).protocol === "https:"
  } catch {
    return false
  }
}

function readJson(rel) {
  const path = join(ROOT, rel)
  if (!existsSync(path)) {
    errors.push(`${rel}: file is missing`)
    return undefined
  }
  try {
    return JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    errors.push(`${rel}: invalid JSON (${error instanceof Error ? error.message : String(error)})`)
    return undefined
  }
}

function checkLogo(label, logo) {
  if (!isNonEmptyString(logo)) {
    errors.push(`${label}: logo must be a non-empty relative path`)
    return
  }
  const full = resolve(ROOT, logo)
  check(!logo.startsWith("/") && !/^[a-zA-Z]:/.test(logo), `${label}: logo must be a relative path`)
  check(!relative(ROOT, full).startsWith(".."), `${label}: logo must stay inside the repository`)
  if (!existsSync(full)) {
    errors.push(`${label}: logo file does not exist: ${logo}`)
    return
  }
  check(/\.svg$/i.test(logo), `${label}: logo must be an SVG for the repository checks (got ${logo})`)
  if (!/\.svg$/i.test(logo)) return
  const svgTag = readFileSync(full, "utf8").match(/<svg\b[^>]*>/i)?.[0] ?? ""
  const width = Number(svgTag.match(/\bwidth="([0-9.]+)"/)?.[1])
  const height = Number(svgTag.match(/\bheight="([0-9.]+)"/)?.[1])
  check(Number.isFinite(width) && Number.isFinite(height), `${logo}: SVG must declare numeric width and height`)
  check(width === height, `${logo}: logo must be 1:1 square (${width}x${height})`)
  check(width >= 128 && height >= 128, `${logo}: logo must be at least 128x128 (${width}x${height})`)
}

function checkAuthor(base, author) {
  if (typeof author === "string") {
    check(isNonEmptyString(author), `${base}: author`)
    return
  }
  if (!author || typeof author !== "object") {
    errors.push(`${base}: author is required`)
    return
  }
  check(isNonEmptyString(author.name), `${base}: author.name`)
  check(isHttpsUrl(author.url), `${base}: author.url must be https`)
}

function checkAntigravityManifest() {
  const base = ".antigravity-plugin/plugin.json"
  const manifest = readJson(base)
  if (manifest === undefined) return manifest
  for (const key of Object.keys(manifest)) check(ANTIGRAVITY_FIELDS.has(key), `${base}: unknown field ${key}`)
  check(manifest.$schema === ANTIGRAVITY_SCHEMA, `${base}: $schema must be ${ANTIGRAVITY_SCHEMA}`)
  check(manifest.name === "supatype", `${base}: name must be supatype in lowercase kebab-case`)
  check(isNonEmptyString(manifest.displayName), `${base}: displayName is required`)
  check(!/^(antigravity|gemini|claude|cursor)\b/i.test(manifest.displayName ?? ""), `${base}: displayName must not start with Antigravity, Gemini, Claude or Cursor`)
  check(isNonEmptyString(manifest.description), `${base}: description is required`)
  const length = manifest.description?.length ?? 0
  check(length >= 120 && length <= 160, `${base}: description must be 120-160 characters (got ${length})`)
  check(/^\d+\.\d+\.\d+$/.test(manifest.version ?? ""), `${base}: version must be MAJOR.MINOR.PATCH`)
  checkLogo(`${base}: logo`, manifest.logo)
  const prompts = manifest.suggestedPrompts
  check(Array.isArray(prompts) && prompts.length >= 1 && prompts.length <= 3, `${base}: suggestedPrompts must contain 1 to 3 prompts`)
  if (Array.isArray(prompts)) prompts.forEach((prompt, i) => check(isNonEmptyString(prompt), `${base}: suggestedPrompts[${i}] must be a non-empty string`))
  checkAuthor(base, manifest.author)
  check(isHttpsUrl(manifest.homepage), `${base}: homepage must be https`)
  check(isHttpsUrl(manifest.repository), `${base}: repository must be https`)
  check(isNonEmptyString(manifest.license), `${base}: license is required`)
  const readme = [".antigravity-plugin/README.md", "README.md"].find((rel) => existsSync(join(ROOT, rel)))
  check(readme !== undefined, `${base}: a README.md is required at the plugin root or in .antigravity-plugin/`)
  if (readme !== undefined) check(readFileSync(join(ROOT, readme), "utf8").trim().length > 0, `${readme}: README must not be empty`)
  return manifest
}

function checkPlatformMcpConfigs() {
  const mcp = readJson("mcp_config.json")
  const server = mcp?.mcpServers?.supatype
  check(server !== undefined && typeof server === "object", "mcp_config.json: mcpServers.supatype is required")
  if (server !== undefined && typeof server === "object") {
    check(server.url === PLATFORM_MCP_URL, `mcp_config.json: mcpServers.supatype.url must be ${PLATFORM_MCP_URL}`)
    check(server.command === undefined, "mcp_config.json: mcpServers.supatype must be remote (no command)")
    check(server.clientSecret === undefined && server.oauth?.clientSecret === undefined, "mcp_config.json: do not include an OAuth client secret")
  }
  const rootMcp = readJson("mcp.json")
  check(rootMcp?.mcpServers?.supatype?.url === PLATFORM_MCP_URL, `mcp.json: mcpServers.supatype.url must be ${PLATFORM_MCP_URL}`)
  const openaiMcp = readJson("plugins/openai/mcp.json")
  check(openaiMcp?.mcpServers?.supatype?.url === PLATFORM_MCP_URL, `plugins/openai/mcp.json: mcpServers.supatype.url must be ${PLATFORM_MCP_URL}`)
}

function checkOtherManifests(antigravity) {
  const manifests = [
    [".cursor-plugin/plugin.json", readJson(".cursor-plugin/plugin.json")],
    [".claude-plugin/plugin.json", readJson(".claude-plugin/plugin.json")],
    ["plugins/openai/plugin.json", readJson("plugins/openai/plugin.json")],
  ]
  for (const [label, manifest] of manifests) {
    if (manifest === undefined) continue
    check(manifest.name === "supatype", `${label}: name must be supatype`)
    check(isNonEmptyString(manifest.version), `${label}: version is required`)
    check(isNonEmptyString(manifest.description), `${label}: description is required`)
  }
  const cursor = manifests[0][1]
  check(
    typeof antigravity?.version !== "string" || typeof cursor?.version !== "string" || antigravity.version === cursor.version,
    `.antigravity-plugin/plugin.json: version (${antigravity?.version}) must match .cursor-plugin/plugin.json (${cursor?.version})`,
  )
}

const antigravity = checkAntigravityManifest()
checkPlatformMcpConfigs()
checkOtherManifests(antigravity)

if (errors.length > 0) {
  for (const message of errors) console.error(`plugin manifests: ${message}`)
  process.exit(1)
}
console.log("Plugin manifests are valid.")
