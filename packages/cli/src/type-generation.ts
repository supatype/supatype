/**
 * Write a project's generated types to disk.
 *
 * `push` used to send `types_path` and `client_path` to the engine and read only `message`,
 * expecting the engine to write the files. It does not write them, so with `output.types`
 * configured the generated TypeScript was printed to the terminal and nothing reached disk:
 * `supatype push` claims to generate types and produced none. `supatype generate` had it right
 * all along, and this is that logic, shared, so the two cannot disagree again.
 *
 * Each path is optional and an absent one is skipped. `generate`, `push` and `dev` all pass
 * {@link projectOutputPaths}, so a project that set no `output` still gets the defaults: `push` and
 * `dev` used to write only what the project configured, and `init` configured nothing, so in a new
 * project a renamed field left the typed client describing a column that no longer existed.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve, sep } from "node:path"
import { generateClientAugmentation } from "@supatype/schema-extract/augmentation-generator"
import type { ContainerEngine } from "./engine-client.js"
import { engineRequestIn } from "./stack-engine.js"
import { isGenerateAnswer } from "./engine-answers.js"
import { generateProjectClient } from "@supatype/schema-extract/client-generator"
import { generateProjectModels } from "@supatype/schema-extract/models-generator"
import { fetchAdminDocumentOrWarn, type EngineAdminDocument } from "./admin-document.js"

/** The client a project imports, beside the generated types. */
const PROJECT_CLIENT_FILENAME = "client.ts"

/** The model details an app hands to its provider, beside the client. */
const PROJECT_MODELS_FILENAME = "models.ts"

/**
 * Where generated output goes when a project has not said otherwise.
 *
 * Exported because two commands need the same answer: `generate` writes these files and
 * `seed` reads one of them, and when they disagreed the builder was written to a path the
 * seed run then reported as missing.
 */
export const DEFAULT_TYPES_PATH = "types/database.ts"
export const DEFAULT_CLIENT_PATH = "supatype/generated/index.d.ts"

/** The seed builder, beside the client, because both are generated from the same schema. */
const SEED_BUILDER_FILENAME = "seed.ts"

export interface GenerateTypesRequest {
  cwd: string
  ast: unknown
  /** Relative path for the database types, from `output.types`. */
  typesPath?: string | undefined
  /** Relative path for the client augmentation, from `output.client`. */
  clientPath?: string | undefined
  /**
   * The project's engine image, for a docker project with no `overrides.engine`: the types come from
   * the engine that pushes, not from whichever host binary is cached.
   */
  engine?: ContainerEngine | undefined
  /**
   * The engine's admin document, unmerged, for a caller that has it, or `"fetch"` to have it asked
   * of `engine`, the engine that makes the types, beside their own calls. The model details are cut
   * from it, so a caller with neither writes no `models.ts`: an empty file would describe a project
   * with no models. A fetch that fails is said so once and writes none.
   */
  admin?: EngineAdminDocument | "fetch" | undefined
}

/** What the writers that run after the document is in hand take: the document itself, not a promise of it. */
export type ResolvedTypesRequest = Omit<GenerateTypesRequest, "admin"> & { admin?: EngineAdminDocument | undefined }

/**
 * Where the generated seed builder lives for this project.
 *
 * One rule, exported, because two things need the answer and a seed run that looked
 * somewhere else would report a missing builder for a file that had just been written.
 */
export function seedBuilderPath(req: {
  typesPath?: string | undefined
  clientPath?: string | undefined
}): string | undefined {
  const directory = req.clientPath ?? req.typesPath
  if (directory === undefined || directory === "") return undefined
  return join(dirname(directory), SEED_BUILDER_FILENAME)
}

/**
 * The same answer for a project that has configured nothing.
 *
 * `generate` writes with the defaults applied, so a reader must resolve them the same way or
 * it looks for a file beside a path the project never set.
 */
export function seedBuilderPathWithDefaults(output?: ProjectOutput): string {
  return seedBuilderPath(projectOutputPaths(output)) ?? join(dirname(DEFAULT_CLIENT_PATH), SEED_BUILDER_FILENAME)
}

/** A project's `output` section, as `supatype.config.ts` declares it. */
export interface ProjectOutput {
  types?: string | undefined
  client?: string | undefined
}

/**
 * Where this project's generated types and client go: what `output` says, else the defaults. A
 * blank path counts as unset, since writing to it would mean writing to the project root.
 */
export function projectOutputPaths(output?: ProjectOutput): { typesPath: string; clientPath: string } {
  const set = (path: string | undefined) => (path !== undefined && path.trim() !== "" ? path : undefined)
  return {
    typesPath: set(output?.types) ?? DEFAULT_TYPES_PATH,
    clientPath: set(output?.client) ?? DEFAULT_CLIENT_PATH,
  }
}

/**
 * The import specifier, from the project root, of the client written beside `outputPath`: what the
 * client's own header tells an app to import. It named "./supatype/client", a file that was never
 * written.
 */
export function projectClientImportPath(outputPath: string): string {
  const dir = dirname(outputPath.replace(/\\/g, "/"))
  return dir === "." ? "./client" : `./${dir}/client`
}

/** Writes what was asked for and returns one message per file, for the caller to report. */
export async function writeGeneratedTypes(req: GenerateTypesRequest): Promise<string[]> {
  const written: string[] = []
  // Started first so it runs beside the types and the seed builder, and awaited when files are written.
  const admin = req.admin === "fetch" ? fetchAdminDocumentOrWarn(req.ast, req.engine) : req.admin

  if (req.typesPath !== undefined && req.typesPath !== "") {
    const result = await generate(req, { ast: req.ast, lang: "typescript" })
    // `code` is the field the engine fills; `message` is the older shape. Reading only `message`
    // and printing it is how the generated file ended up in the terminal.
    const code = result.code ?? result.message
    if (code === undefined) {
      throw new Error("Engine returned no output for type generation.")
    }
    const outPath = resolve(req.cwd, req.typesPath)
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, code, "utf8")
    written.push(`Types written to ${req.typesPath}`)
  }

  const seed = await writeSeedBuilder(req)
  if (seed !== undefined) written.push(seed)

  written.push(...writeAstDerivedOutputs({ ...req, admin: await admin }))

  return written
}

/**
 * The typed seed builder, beside the client, from the engine. Shared by `generate`, `push` and
 * `dev`: it was written by the first two only, so a project worked on through `dev` kept a builder
 * describing the schema as `init` left it. Returns the message to report, or undefined when the
 * project has no output path to put it beside.
 */
export async function writeSeedBuilder(req: GenerateTypesRequest): Promise<string | undefined> {
  const seedPath = seedBuilderPath(req)
  if (seedPath === undefined) return undefined
  const result = await generate(req, { ast: req.ast, lang: "typescript", artifact: "seed" })
  const code = result.code ?? result.message
  if (code === undefined) {
    throw new Error("Engine returned no output for the seed builder.")
  }
  const outPath = resolve(req.cwd, seedPath)
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, code, "utf8")
  return `Seed builder written to ${toPosix(seedPath)}`
}

/** One `/generate` run, in the project's engine image when it has one, else the host binary. */
async function generate(
  req: GenerateTypesRequest,
  body: Record<string, unknown>,
): Promise<{ code?: string; message?: string }> {
  return engineRequestIn(req.engine, "/generate", body, isGenerateAnswer)
}

/**
 * The generated files that come from the AST alone, with no engine round trip.
 *
 * Shared because three commands need them and only one was writing them. `push` and `generate`
 * call {@link writeGeneratedTypes}; `dev` has its own type generation, for good reasons it should
 * keep, and so never wrote these at all. The result was a project developed entirely through
 * `supatype dev` that never received `index.d.ts`, so the module augmentation that makes
 * `createClient` typed without a generic never happened, and never received the generated client,
 * so every exact-value column fell back to asking the API.
 *
 * Kept separate from the types branch above rather than folding `dev` into it: that branch slices
 * the engine's output from a marker and treats a failure as fatal, and `dev` must do neither.
 */
export function writeAstDerivedOutputs(req: ResolvedTypesRequest): string[] {
  const written: string[] = []

  if (req.clientPath !== undefined && req.clientPath !== "") {
    writeGeneratedFile(req.cwd, req.clientPath, generateClientAugmentation(req.ast))
    written.push(`Client augmentation written to ${req.clientPath}`)
  }

  // The client the project imports. One file carrying the augmentation, the exact-value columns
  // and a re-export of `createClient`, so an app writes a single import and tsconfig cannot lose
  // any of it. See `client-generator.ts` for what each part replaced.
  // Beside `output.client` when set, otherwise beside `output.types`. A project that configured
  // only types still gets a usable client: this one file carries the augmentation and the exact
  // columns as well as `createClient`, so without it the project has types and no way to use them
  // that knows anything about its schema.
  const clientDir = req.clientPath ?? req.typesPath
  if (clientDir !== undefined && clientDir !== "") {
    const relative = join(dirname(clientDir), PROJECT_CLIENT_FILENAME)
    writeGeneratedFile(req.cwd, relative, generateProjectClient(req.ast, projectClientImportPath(clientDir)))
    written.push(`Client written to ${toPosix(relative)}`)
  }

  const models = writeModelDetails(req)
  if (models !== undefined) written.push(models)

  return written
}

/**
 * Where `models.ts` goes: beside the client, or undefined when the project has no output folder.
 * Native `dev` asks it before spawning the engine for the document.
 */
export function modelDetailsPath(req: Pick<GenerateTypesRequest, "clientPath" | "typesPath">): string | undefined {
  const clientDir = req.clientPath ?? req.typesPath
  return clientDir === undefined || clientDir === "" ? undefined : join(dirname(clientDir), PROJECT_MODELS_FILENAME)
}

/**
 * The model details, beside the client, from the engine's admin document in `req.admin`. Nothing
 * is written, and undefined comes back, when the caller has no document or the project has no
 * output folder: an empty file would describe a project with no models, which is worse than a
 * missing one. Exported for `dev` alone: its document exists only after `writeAstDerivedOutputs`
 * has run, which must not wait for the engine, so it cannot go through that function.
 */
export function writeModelDetails(req: ResolvedTypesRequest): string | undefined {
  const relative = modelDetailsPath(req)
  if (req.admin === undefined || relative === undefined) return undefined
  writeGeneratedFile(req.cwd, relative, generateProjectModels(req.admin, req.ast))
  return `Model details written to ${toPosix(relative)}`
}

/**
 * One generated file at `relative` under `cwd`, its folder made first. A file that already holds
 * this text is left alone, so a regenerate that changes nothing does not touch the modification
 * time an app's dev server watches.
 */
function writeGeneratedFile(cwd: string, relative: string, text: string): void {
  const outPath = resolve(cwd, relative)
  if (existsSync(outPath) && readFileSync(outPath, "utf8") === text) return
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, text, "utf8")
}

/** Reported with forward slashes, so the message reads the same on every platform. */
function toPosix(path: string): string {
  return path.split(sep).join("/")
}
