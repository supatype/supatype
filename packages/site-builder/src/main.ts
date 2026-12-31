/**
 * `supatype-site-build`: one Cloud site build in, a directory of static files out.
 *
 * Reads the build manifest from SUPATYPE_BUILD_MANIFEST (JSON) or <request-dir>/manifest.json, and
 * the source from gzipped tar parts under SUPATYPE_BUILD_SOURCE_DIR (/source/part-000 ...) or
 * <request-dir>/source.tar.gz. Unpacks the source into a fresh work directory, installs
 * dependencies, runs the CLI's own framework detection and `supatype build` with public build
 * values and declared build secrets from SUPATYPE_BUILD_SECRETS_DIR (/build/secrets), copies the
 * output directory to SUPATYPE_BUILD_OUTPUT_DIR (/output), and when the manifest carries an
 * uploadUrl, tars the output and POSTs it with the token at SUPATYPE_BUILD_TOKEN_FILE
 * (/build/token/token). Exits 0 only when the build and any output upload finished.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spaIndexError, validateBuildOutput } from "@supatype/cli/framework"
import { resolveBuildPlan, splitBuildCommand, type BuildPlan } from "./build-plan.js"
import { buildEnv, readDeclaredSecrets } from "./env.js"
import { parseManifest, type BuildManifest } from "./manifest.js"
import { copyBuildOutput } from "./output.js"
import { runCliBuild, runInstall } from "./process.js"
import { extractSourceArchive, MAX_SOURCE_BYTES } from "./source-archive.js"
import { uploadOutput } from "./upload.js"

interface EntryArgs {
  requestDir: string
  sourceDir: string | undefined
  outputDir: string
  secretsDir: string | undefined
  tokenFile: string | undefined
  cliPath: string
  workDir: string | undefined
}

const DEFAULTS = {
  requestDir: "/request",
  outputDir: "/output",
  secretsDir: "/secrets",
  cliPath: "/app/bin/supatype",
}

function envArgs(env: NodeJS.ProcessEnv): EntryArgs {
  return {
    requestDir: env["SUPATYPE_BUILD_REQUEST_DIR"] ?? DEFAULTS.requestDir,
    sourceDir: env["SUPATYPE_BUILD_SOURCE_DIR"],
    outputDir: env["SUPATYPE_BUILD_OUTPUT_DIR"] ?? DEFAULTS.outputDir,
    secretsDir: env["SUPATYPE_BUILD_SECRETS_DIR"],
    tokenFile: env["SUPATYPE_BUILD_TOKEN_FILE"],
    cliPath: DEFAULTS.cliPath,
    workDir: undefined,
  }
}

function argValue(argv: readonly string[], index: number, name: string): string {
  const value = argv[index + 1]
  if (value === undefined || value === "") throw new Error(`${name} needs a directory or path`)
  return value
}

/** Reads the entry arguments; flags override the Cloud environment defaults. */
export function parseArgs(argv: readonly string[], env: NodeJS.ProcessEnv = process.env): EntryArgs {
  const args = envArgs(env)
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === "--request-dir") args.requestDir = argValue(argv, i++, flag)
    else if (flag === "--source-dir") args.sourceDir = argValue(argv, i++, flag)
    else if (flag === "--output-dir") args.outputDir = argValue(argv, i++, flag)
    else if (flag === "--secrets-dir") args.secretsDir = argValue(argv, i++, flag)
    else if (flag === "--token-file") args.tokenFile = argValue(argv, i++, flag)
    else if (flag === "--work-dir") args.workDir = argValue(argv, i++, flag)
    else if (flag === "--cli") args.cliPath = argValue(argv, i++, flag)
    else throw new Error(`unknown argument: ${String(flag)}`)
  }
  return args
}

function secretsDirectory(args: EntryArgs): string {
  if (args.secretsDir !== undefined && args.secretsDir !== "") return args.secretsDir
  const nested = join(args.requestDir, "secrets")
  return existsSync(DEFAULTS.secretsDir) ? DEFAULTS.secretsDir : existsSync(nested) ? nested : DEFAULTS.secretsDir
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(`could not read ${label}: ${err instanceof Error ? err.message : String(err)}`)
  }
}

function readManifest(args: EntryArgs): BuildManifest {
  const inline = process.env["SUPATYPE_BUILD_MANIFEST"]
  if (inline !== undefined && inline.trim() !== "") return parseManifest(parseJson(inline, "SUPATYPE_BUILD_MANIFEST"))
  const path = join(args.requestDir, "manifest.json")
  return parseManifest(parseJson(readFileSync(path, "utf8"), path))
}

function readSourcePart(sourceDir: string, index: number): Buffer {
  const name = `part-${String(index).padStart(3, "0")}`
  return readFileSync(join(sourceDir, name))
}

function checkedSourceArchive(archive: Buffer): Buffer {
  if (archive.length > MAX_SOURCE_BYTES) throw new Error(`source archive is over ${MAX_SOURCE_BYTES} bytes`)
  return archive
}

function readSourceArchive(args: EntryArgs, manifest: BuildManifest): Buffer {
  const sourceDir = args.sourceDir
  if (sourceDir === undefined || sourceDir === "") {
    return checkedSourceArchive(readFileSync(join(args.requestDir, "source.tar.gz")))
  }
  if (manifest.sourceParts === undefined) throw new Error("sourceParts is required in the manifest when reading source parts")
  const parts = Array.from({ length: manifest.sourceParts }, (_, index) => readSourcePart(sourceDir, index))
  return checkedSourceArchive(Buffer.concat(parts))
}

function assertOutput(outputDir: string, spa: boolean): void {
  const problem = validateBuildOutput(outputDir)
  if (problem !== null) throw new Error(problem)
  const spaProblem = spaIndexError(outputDir, spa)
  if (spaProblem !== null) throw new Error(spaProblem)
}

async function runBuildSteps(cliPath: string, plan: BuildPlan, env: NodeJS.ProcessEnv, secrets: Readonly<Record<string, string>>, locked: boolean): Promise<void> {
  process.stdout.write(`Building ${plan.framework} in ${plan.appDir} with ${plan.packageManager}.\n`)
  if (plan.buildCommand === "") return
  const secretValues = Object.values(secrets)
  await runInstall({ packageManager: plan.packageManager, appDir: plan.appDir, env, secrets: secretValues, locked })
  await runCliBuild(cliPath, plan.appDir, splitBuildCommand(plan.buildCommand), env, secretValues)
}

async function uploadIfNeeded(args: EntryArgs, manifest: BuildManifest): Promise<void> {
  if (manifest.uploadUrl === undefined) return
  const tokenFile = args.tokenFile
  if (tokenFile === undefined || tokenFile === "") {
    throw new Error("SUPATYPE_BUILD_TOKEN_FILE or --token-file is required when uploadUrl is set")
  }
  const token = readFileSync(tokenFile, "utf8").trim()
  process.stdout.write("Uploading build output.\n")
  await uploadOutput({ outputDir: args.outputDir, uploadUrl: manifest.uploadUrl, token })
}

async function build(args: EntryArgs): Promise<void> {
  const manifest = readManifest(args)
  const workRoot = args.workDir ?? mkdtempSync(join(tmpdir(), "supatype-site-build-"))
  try {
    const sourceRoot = join(workRoot, "source")
    extractSourceArchive(readSourceArchive(args, manifest), sourceRoot)
    const plan = resolveBuildPlan(manifest.build, sourceRoot)
    const secrets = readDeclaredSecrets(secretsDirectory(args), manifest.secrets)
    const env = buildEnv({ baseEnv: process.env, manifest, secrets })
    await runBuildSteps(args.cliPath, plan, env, secrets, manifest.install === "locked")
    assertOutput(plan.outputDir, plan.spa)
    copyBuildOutput(plan.outputDir, args.outputDir)
    await uploadIfNeeded(args, manifest)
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
