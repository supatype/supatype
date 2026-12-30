/**
 * The engine's admin document for a schema, as the model details are cut from it.
 *
 * The one owner of that document for every command: how it is asked for, what counts as having
 * none, and what is said when `models.ts` could not be refreshed. `push`, `dev` and `generate` all
 * come through here, so none of them writes `models.ts` from a document another would have shaped
 * differently, and none words the warning itself.
 *
 * It is the engine's own output with the system relation targets put back, and NOT the document
 * `admin-config.json` holds: that one has the project's admin roles, name and preview addresses
 * merged in afterwards (`studio-admin-roles.ts`), and none of that is for an app. The type says so:
 * {@link EngineAdminDocument} is only made here, from the engine's output, and a merged document
 * (a plain record) is not assignable to it.
 */
import { isJsonObject } from "@supatype/shared"
import { errorMessage } from "./error-message.js"
import { isAnyAnswer } from "./engine-answers.js"
import type { ContainerEngine } from "./engine-client.js"
import { restoreSystemRelationTargets } from "@supatype/schema-extract/restore-system-relation-targets"
import { engineRequestIn } from "./stack-engine.js"

declare const unmerged: unique symbol

/** The engine's admin document, unmerged: no roles, project name or preview addresses in it. */
export type EngineAdminDocument = Readonly<Record<string, unknown>> & { readonly [unmerged]: true }

/** True for what {@link finishAdminDocument} accepts. Asserts the brand: only that function calls it. */
function isEngineAdminDocument(value: unknown): value is EngineAdminDocument {
  return isJsonObject(value)
}

/**
 * The engine's answer as an {@link EngineAdminDocument}, system relation targets put back, or
 * undefined when it is not an object: the one rule for having no document, whichever way the engine
 * was run.
 */
export function finishAdminDocument(raw: unknown, ast: unknown): EngineAdminDocument | undefined {
  if (!isEngineAdminDocument(raw)) return undefined
  restoreSystemRelationTargets(raw, ast)
  return raw
}

/** The admin document for `ast`, from `engine`, or from the host binary when there is none. Throws when there is none. */
export async function fetchAdminDocument(ast: unknown, engine?: ContainerEngine): Promise<EngineAdminDocument> {
  const document = finishAdminDocument(await engineRequestIn(engine, "/admin", { ast }, isAnyAnswer), ast)
  if (document === undefined) throw new Error("the engine's admin answer was not a document")
  return document
}

/**
 * What every command says when it could not refresh `models.ts`. A file left from the last run
 * still describes the old schema, so saying so is the only way it is not stale without anyone knowing.
 */
export function warnModelDetailsNotUpdated(reason: string): void {
  console.warn(`[supatype] supatype/generated/models.ts was not updated, so it may describe an older schema: ${reason}`)
}

/** {@link fetchAdminDocument}, or undefined after saying why `models.ts` was not updated. Never rejects. */
export async function fetchAdminDocumentOrWarn(ast: unknown, engine?: ContainerEngine): Promise<EngineAdminDocument | undefined> {
  try {
    return await fetchAdminDocument(ast, engine)
  } catch (err) {
    warnModelDetailsNotUpdated(errorMessage(err))
    return undefined
  }
}
