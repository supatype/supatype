import type { DeployTarget } from "../../src/resolve-target.js"

/** The target `resolveTarget` returns for `--direct`: the engine run against `databaseUrl`, no server. */
export function directTarget(databaseUrl: string): DeployTarget {
  return {
    mode: "direct",
    environment: "local",
    projectRef: "demo",
    apiBaseUrl: "",
    apiPrefix: "/platform/v1",
    link: null,
    databaseUrl,
  }
}

/** `target` when a `beforeEach` has set it, else a thrown error saying the test ran too early. */
export function requireTarget(target: DeployTarget | undefined): DeployTarget {
  if (target === undefined) throw new Error("The test target is not set yet.")
  return target
}
