/**
 * The files Cloud's compile Job prints for the app builder, in the form `supatype generate` writes them:
 * `client.ts` beside the AST of a compile that asks for it, and `models.ts` from an admin document.
 */
import { generateProjectClient } from "./client-generator.js"
import { refusal, type CompileOutcome, type ModelsOutcome, type ModelsRequest } from "./compile-request.js"
import { generateProjectModels } from "./models-generator.js"
import { restoreSystemRelationTargets } from "./restore-system-relation-targets.js"

/** The largest generated file printed: the Job's log is read up to a limit, and the AST must fit beside it. */
export const MAX_GENERATED_BYTES = 1024 * 1024

const fits = (text: string): boolean => Buffer.byteLength(text) <= MAX_GENERATED_BYTES

/** `{ client }` for this AST, or nothing when it cannot be generated or is too large: the compile still answers. */
export function clientBeside(ast: unknown): { client?: string } {
  try {
    const client = generateProjectClient(ast)
    return fits(client) ? { client } : {}
  } catch {
    return {}
  }
}

/** `models.ts` from the engine's admin document for the AST, as the CLI cuts it. */
export function modelsOutcome({ models: { admin, ast } }: ModelsRequest): ModelsOutcome | CompileOutcome {
  restoreSystemRelationTargets(admin, ast)
  const models = generateProjectModels(admin, ast)
  return fits(models) ? { ok: true, modelsOnly: true, models } : refusal("compile_failed", "The model details are too large to print")
}
