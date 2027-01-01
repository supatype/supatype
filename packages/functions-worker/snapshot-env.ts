/**
 * Reads the per-function env files, the service-role key file, and the route list before the
 * worker starts.
 *
 * entrypoint.sh and the CLI pass the env snapshot in SUPATYPE_FUNCTION_ENV_SNAPSHOT, because their
 * static --deny-read applies to the worker process too, and the route list in
 * SUPATYPE_FUNCTION_ROUTES, because denying a per-function env file inside the functions root also
 * denies reading that directory. The worker deletes the secret snapshot before importing handlers.
 */
import { discoverRoutes } from "./discover.ts"
import { runtime } from "./runtime.ts"
import { collectFunctionEnvSnapshot, type FunctionRoutesSnapshot } from "./secret-env.ts"

/** The functions and hooks routes under the roots `env` names, discovered before the deny applies. */
export async function collectFunctionRoutes(env: (name: string) => string | undefined): Promise<FunctionRoutesSnapshot> {
  const roots = [
    ["functions", (env("SUPATYPE_FUNCTIONS_ROOT") ?? env("SUPATYPE_DENO_FUNCTIONS_DIR") ?? "").trim()],
    ["hooks", (env("SUPATYPE_HOOKS_ROOT") ?? "").trim()],
  ] as const
  const routes: FunctionRoutesSnapshot = {}
  for (const [key, root] of roots) {
    if (root === "") continue
    const found = await discoverRoutes(root)
    routes[key] = found.map((route) => ({ name: route.name, entrypoint: route.entrypoint }))
  }
  return routes
}

if (runtime.isMainModule(import.meta.url)) {
  const env = (name: string): string | undefined => runtime.env.get(name)
  if (runtime.args[0] === "routes") {
    console.log(JSON.stringify(await collectFunctionRoutes(env)))
  } else {
    console.log(JSON.stringify(await collectFunctionEnvSnapshot(env, { includeServiceRoleKey: true })))
  }
}
