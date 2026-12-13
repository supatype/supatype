/**
 * Waiting for the bundled Postgres: as `dev` starts it, and again once the rest of the stack is up.
 *
 * `up -d` recreates `db` when its definition changed after Postgres was started for the schema
 * push, so `dev` waits for it again. A wait that runs out is a failed start like any other: the
 * dev session is ended, the database's logs are kept, and `dev` exits non-zero with what happened,
 * rather than an `Error` thrown up past all of that.
 */

import type { DockerAnswer } from "./docker-exec.js"
import type { DockerBrandOptions } from "./docker-runtime.js"
import { errorMessage } from "./error-message.js"
import { exitComposeFailed } from "./self-host-compose.js"

export interface DatabaseReadySteps {
  /** Resolves once Postgres answers; throws when it has not by the deadline. */
  waitHealthy: () => Promise<void>
  /** Save and print the db container's logs. */
  dumpLogs: (reason: string) => void
  /** Release what the dev session holds, as every other failed start does. */
  onFailure?: () => void
  brand?: DockerBrandOptions
}

export async function waitForDatabaseAfterUp(steps: DatabaseReadySteps): Promise<void> {
  try {
    await steps.waitHealthy()
  } catch (err) {
    const message = errorMessage(err)
    steps.onFailure?.()
    steps.dumpLogs("the stack came up without Postgres answering")
    exitComposeFailed(
      1,
      `Postgres did not answer again after the rest of the stack came up (${message}).`,
      steps.brand,
    )
  }
}

/** Whether the project's own database is there, read from a `psql` connection to it. */
export type ProjectDatabaseState = "present" | "missing" | "unknown"

/**
 * What a `psql` connection to `database` said about it. "unknown" for any failure that is not that
 * database being absent: a wrong password or a slow `docker exec` is not this check's to report.
 */
export function projectDatabaseState(
  answer: Pick<DockerAnswer, "status" | "stderr">,
  database: string,
): ProjectDatabaseState {
  if (answer.status === 0) return "present"
  return answer.stderr.includes(`database "${database}" does not exist`) ? "missing" : "unknown"
}

/**
 * Postgres answers, but the project's database is not in it.
 *
 * What a first start of the data volume that died part way leaves behind. The entrypoint creates
 * POSTGRES_DB only on an empty data directory, after initdb. When that first start exits between
 * the two (pg_ctl giving up on a slow machine), compose restarts the container onto the directory
 * initdb left, the image skips first-time setup, and the server runs with no project database.
 * Nothing after that can succeed, and no later start repairs it.
 */
export class ProjectDatabaseMissingError extends Error {
  constructor(readonly database: string) {
    super(`Postgres is running, but the project's database "${database}" does not exist`)
    this.name = "ProjectDatabaseMissingError"
  }
}

/**
 * Wait for the bundled Postgres as `dev` starts it, failing the start when the project's database
 * is missing ({@link ProjectDatabaseMissingError}). Any other failure is the caller's, as before,
 * once the database's logs are kept: a first start that never answered left nothing to read.
 */
export async function waitForFirstDatabaseStart(steps: DatabaseReadySteps): Promise<void> {
  try {
    await steps.waitHealthy()
  } catch (err) {
    if (!(err instanceof ProjectDatabaseMissingError)) {
      steps.dumpLogs(`Postgres did not answer on its first start (${errorMessage(err)})`)
      throw err
    }
    steps.onFailure?.()
    steps.dumpLogs("Postgres came up without the project's database")
    exitComposeFailed(
      1,
      `${err.message}. The data volume's first start stopped before creating it, and Postgres does ` +
        "not run first-time setup on a volume that already holds data. Start again from an empty " +
        "local database with `supatype dev --reset-db`.",
      steps.brand,
    )
  }
}
