/**
 * The engine's admin document for a schema, as the model details are cut from it.
 *
 * One function for every command that needs it, so `push`, `dev` and `generate` ask the engine the
 * same way and no command writes `models.ts` from a document another one would have shaped
 * differently. It is the engine's own output with the system relation targets put back, and NOT the
 * document `admin-config.json` holds: that one has the project's admin roles, name and preview
 * addresses merged in afterwards (`studio-admin-roles.ts`), and none of that is for an app.
 */
import { errorMessage } from "./error-message.js"
import { isAnyAnswer } from "./engine-answers.js"
import type { ComposeEngine } from "./engine-client.js"
import { restoreSystemRelationTargets } from "./restore-system-relation-targets.js"
import { engineRequestIn } from "./stack-engine.js"

/** The admin document for `ast`, from `engine`, or from the host binary when there is none. */
export async function fetchAdminDocument(ast: unknown, engine?: ComposeEngine): Promise<unknown> {
  const admin = await engineRequestIn(engine, "/admin", { ast }, isAnyAnswer)
  restoreSystemRelationTargets(admin, ast)
  return admin
}

/**
 * What a command says when it could not refresh `models.ts`. A file left from the last run still
 * describes the old schema, so saying so is the only way it is not stale without anyone knowing.
 */
export function modelDetailsNotUpdated(reason: string): string {
  return `supatype/generated/models.ts was not updated, so it may describe an older schema: ${reason}`
}

/** {@link fetchAdminDocument}, or undefined with {@link modelDetailsNotUpdated} passed to `say` when it fails. */
export async function fetchAdminDocumentOrSay(
  ast: unknown,
  say: (message: string) => void,
  engine?: ComposeEngine,
): Promise<unknown> {
  try {
    return await fetchAdminDocument(ast, engine)
  } catch (err) {
    say(modelDetailsNotUpdated(errorMessage(err)))
    return undefined
  }
}
