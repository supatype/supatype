#!/usr/bin/env node
/**
 * Local validation for the Antigravity plugin on a machine with the Antigravity CLI (`agy`).
 * Installs `agy` first if it is missing:
 *
 *   Windows: irm https://antigravity.google/cli/install.ps1 | iex
 *   macOS/Linux: curl -fsSL https://antigravity.google/cli/install.sh | bash
 *
 * Runs the Antigravity validator against this repo, treating the expected multi-tool warning on
 * root mcp.json as allowed (the same server is in mcp_config.json for Antigravity), installs the
 * plugin into the local Antigravity profile, and confirms Antigravity lists its skill and MCP
 * server. Real OAuth sign-in and tool calls still need the Antigravity UI/CLI session.
 *
 *   node scripts/validate-antigravity-plugin.mjs [--validate-only]
 */
import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const args = new Set(process.argv.slice(2))
const validateOnly = args.has("--validate-only")

function die(message) {
  console.error(`antigravity validation: ${message}`)
  process.exit(1)
}

function findAgy() {
  const candidates = [
    process.env.AGY_BIN,
    process.platform === "win32" && process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "agy", "bin", "agy.exe") : undefined,
    process.platform !== "win32" ? join(homedir(), ".local", "bin", "agy") : undefined,
    "agy",
  ].filter(Boolean)
  for (const candidate of candidates) {
    if (candidate !== "agy" && !existsSync(candidate)) continue
    const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" })
    if (probe.status === 0) return { bin: candidate, version: probe.stdout.trim() }
  }
  die(
    "Antigravity CLI (agy) was not found. Install it first:\n" +
      "  Windows:     irm https://antigravity.google/cli/install.ps1 | iex\n" +
      "  macOS/Linux: curl -fsSL https://antigravity.google/cli/install.sh | bash\n" +
      "Then reopen the terminal, or set AGY_BIN to the binary path.",
  )
}

function runAgy(bin, commandArgs) {
  return spawnSync(bin, commandArgs, { cwd: ROOT, encoding: "utf8" })
}

function parseJson(label, text) {
  try {
    return JSON.parse(text)
  } catch {
    die(`${label} did not return valid JSON:\n${text}`)
  }
}

const { bin, version } = findAgy()
console.log(`Antigravity CLI: ${bin} (${version})`)

const validation = runAgy(bin, ["plugin", "validate", ".", "--strict", "--json"])
const report = parseJson("agy plugin validate", validation.stdout)
if (!report || typeof report !== "object") die("agy plugin validate returned no report")

const allowedMultitoolWarning = (finding) =>
  finding.severity === "warning" &&
  finding.file === "mcp.json" &&
  /^never loaded: mcp\.json is read only for Agent Plugins plugins/.test(finding.message ?? "")

const findings = Array.isArray(report.findings) ? report.findings : []
const errors = findings.filter((finding) => finding.severity === "error")
const unexpectedWarnings = findings.filter((finding) => finding.severity === "warning" && !allowedMultitoolWarning(finding))
const errorsList = [...errors, ...unexpectedWarnings]
if (errorsList.length > 0) {
  for (const finding of errorsList) console.error(`  [${finding.severity}] ${finding.file}: ${finding.message}`)
  die(`agy plugin validate reported ${errorsList.length} blocking finding(s)`)
}
if (report.name !== "supatype") die(`unexpected plugin name: ${report.name}`)
if (report.components?.mcpServers !== 1) die(`expected 1 MCP server, got ${report.components?.mcpServers}`)
if (report.components?.skills !== 1) die(`expected 1 skill, got ${report.components?.skills}`)
console.log(`Plugin validation: pass (${findings.length} allowed multi-tool warning(s), 0 blocking findings)`)

if (!validateOnly) {
  const install = runAgy(bin, ["plugin", "install", ROOT])
  if (install.status !== 0) die(`agy plugin install failed:\n${install.stdout}\n${install.stderr}`)
  const listed = runAgy(bin, ["plugin", "list", "--json"])
  if (listed.status !== 0) die(`agy plugin list failed:\n${listed.stdout}\n${listed.stderr}`)
  const plugins = parseJson("agy plugin list", listed.stdout)
  const plugin = Array.isArray(plugins) ? plugins.find((entry) => entry.name === "supatype") : undefined
  if (!plugin) die("agy plugin list does not include supatype after install")
  if (plugin.enabled !== true) die("installed supatype plugin is not enabled")
  if (!Array.isArray(plugin.skills) || !plugin.skills.includes("supatype")) die("installed supatype plugin has no supatype skill")
  if (!Array.isArray(plugin.mcpServers) || !plugin.mcpServers.includes("supatype")) die("installed supatype plugin has no supatype MCP server")
  console.log(`Plugin install: supatype ${plugin.version} enabled at ${plugin.path}`)
  console.log("Installed components: skill supatype, MCP server supatype (https://mcp.supatype.com/mcp)")
}

console.log("Next manual check: open Antigravity, sign in to Supatype through OAuth, then run a read tool.")
