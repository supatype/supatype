/**
 * `supatype-site-build`: one Cloud site build in, a directory of static files out.
 *
 * Reads the request directory (manifest.json and source.tar.gz), unpacks the source into a fresh
 * work directory, installs dependencies, runs the CLI's own framework detection and `supatype build`
 * with public build values and declared build secrets, and copies the output directory to the
 * mounted output directory. Exits 0 only when the output was written.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spaIndexError, validateBuildOutput } from "@supatype/cli/framework"
import { resolveBuildPlan, splitBuildCommand } from "./build-plan.js"
import { buildEnv, readDeclaredSecrets } from "./env.js"
import { parseManifest } from "./manifest.js"
import { copyBuildOutput } from "./output.js"
import { runCliBuild, runInstall } from "./process.js"
import { extractSourceArchive } from "./source-archive.js"

interface EntryArgs {
  requestDir: string
  outputDir: string
  secretsDir?: string
  cliPath: string
  workDir?: string
}

const DEFAULTS = { requestDir: "/request", outputDir: "/output", secretsDir: "/secrets", cliPath: "/app/bin/supatype" }

function argValue(argv: readonly string[], index: number, name: string): string {
  const value = argv[index + 1]
  if (value === undefined || value === "") throw new Error(`${name} needs a directory or path`)
  return value
}

/** Reads the entry arguments; only the options the image documents are accepted. */
export function parseArgs(argv: readonly string[]): EntryArgs {
  const args: EntryArgs = { requestDir: DEFAULTS.requestDir, outputDir: DEFAULTS.outputDir, cliPath: DEFAULTS.cliPath }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === "--request-dir") args.requestDir = argValue(argv, i++, flag)
    else if (flag === "--output-dir") args.outputDir = argValue(argv, i++, flag)
    else if (flag === "--secrets-dir") args.secretsDir = argValue(argv, i++, flag)
    else if (flag === "--work-dir") args.workDir = argValue(argv, i++, flag)
    else if (flag === "--cli") args.cliPath = argValue(argv, i++, flag)
    else throw new Error(`unknown argument: ${String(flag)}`)
  }
  return args
}

function secretsDirectory(args: EntryArgs): string {
  if (args.secretsDir !== undefined) return args.secretsDir
  const nested = join(args.requestDir, "secrets")
  return existsSync(DEFAULTS.secretsDir) ? DEFAULTS.secretsDir : existsSync(nested) ? nested : DEFAULTS.secretsDir
}

function readManifest(requestDir: string): ReturnType<typeof parseManifest> {
  const path = join(requestDir, "manifest.json")
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, "utf8"))
  } catch (err) {
    throw new Error(`could not read ${path}: ${err instanceof Error ? err.message : String(err)}`)
  }
  return parseManifest(raw)
}

function assertOutput(outputDir: string, spa: boolean): void {
  const problem = validateBuildOutput(outputDir)
  if (problem !== null) throw new Error(problem)
  const spaProblem = spaIndexError(outputDir, spa)
  if (spaProblem !== null) throw new Error(spaProblem)
}

async function build(args: EntryArgs): Promise<void> {
  const manifest = readManifest(args.requestDir)
  const workRoot = args.workDir ?? mkdtempSync(join(tmpdir(), "supatype-site-build-"))
  try {
    const sourceRoot = join(workRoot, "source")
    extractSourceArchive(readFileSync(join(args.requestDir, "source.tar.gz")), sourceRoot)
    const plan = resolveBuildPlan(manifest.build, sourceRoot)
    const secrets = readDeclaredSecrets(secretsDirectory(args), manifest.secrets)
    const env = buildEnv({ baseEnv: process.env, manifest, secrets })
    const secretValues = Object.values(secrets)
    process.stdout.write(`Building ${plan.framework} in ${plan.appDir} with ${plan.packageManager}.\n`)
    if (plan.buildCommand !== "") {
      await runInstall(plan.packageManager, plan.appDir, env, secretValues)
      await runCliBuild(args.cliPath, plan.appDir, splitBuildCommand(plan.buildCommand), env, secretValues)
    }
    assertOutput(plan.outputDir, plan.spa)
    copyBuildOutput(plan.outputDir, args.outputDir)
    process.stdout.write("Site build finished.\n")
  } finally {
    if (args.workDir === undefined) rmSync(workRoot, { recursive: true, force: true })
  }
}

async function entry(): Promise<void> {
  try {
    await build(parseArgs(process.argv.slice(2)))
  } catch (err: unknown) {
    process.stderr.write(`supatype site-build: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  }
}

void entry()
