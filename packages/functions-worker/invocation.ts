import { AsyncLocalStorage } from "node:async_hooks"

/**
 * What a function is told about the call it is serving, and the store that carries it.
 *
 * # Why this exists at all
 *
 * The worker used to deliver this through `Deno.env`: it set `SUPATYPE_SERVICE_ROLE_KEY` and the
 * rest before calling the handler and restored them afterwards. `Deno.env` is process-global, so
 * two concurrent invocations would read each other's values, a service-role key granted to one
 * route and not the other among them. The defence was a lock held across the *whole* handler, so the
 * worker executed exactly one invocation at a time.
 *
 * That is a throughput property nobody chose: a function waiting two seconds on a third-party API
 * blocked every other function in the project for two seconds, and on cloud there is one worker per
 * project. It was invisible because `supatype dev` generates a router with the same lock, so local
 * behaved exactly like production.
 *
 * Nothing per-invocation goes into the environment now. It is passed to the handler as a second
 * argument and carried here for the things a handler cannot be handed directly, so there is no
 * global to protect and no reason to serialise.
 *
 * # What is *not* here
 *
 * `SUPATYPE_URL`, `SUPATYPE_ANON_KEY` and the other invariants. Those are set once by compose or by
 * the deployment and never differ between invocations, so they stay in the environment where they
 * already are. The old code read each one out of the environment and set it straight back, which
 * looked like scoping and achieved nothing.
 */
export interface FunctionContext {
  /** Unique to this invocation. Every log line it writes carries the same value. */
  readonly executionId: string
  /** The function or hook route being served. */
  readonly functionName: string
  /**
   * The project's API base URL, reachable from inside this container: for calling the API from the
   * function. Under compose it is `http://kong:8100`, Kong's worker listener, a name nothing outside the stack resolves.
   */
  readonly url: string
  /**
   * The project's public address, the gateway URL a browser or an app uses: for links you give to
   * people (an email, a redirect, a URL in a response). Falls back to `url` when the deployment did
   * not set `SUPATYPE_PUBLIC_URL`, and the worker warns once at start when it does.
   */
  readonly publicUrl: string
  readonly anonKey: string
  /**
   * Present only for a route the project granted it.
   *
   * Withheld from the process environment before any handler is imported, so a function that was
   * not granted it cannot reach it by reading `Deno.env` either.
   */
  readonly serviceRoleKey?: string
  /**
   * A raw Postgres connection URL. Off by default: present only when the operator sets
   * `SUPATYPE_FUNCTIONS_DB_URL`, which compose hands this worker as `SUPATYPE_DB_URL` (and joins it
   * to the `functions-db` network when the URL names the stack's `db`).
   *
   * It connects as whatever role the URL names and is not a request through the API, so model
   * hooks do not run. Row rules and field masking apply for that role: a superuser or BYPASSRLS
   * role (the admin role, service_role) skips both. The operator should give it a least-privilege
   * login role that is neither, granted only what the functions need, never the admin URL. A
   * credential: never returned or logged.
   */
  readonly dbUrl?: string
  readonly region: string
  /**
   * Values from the functions directory's `.env.local` (or `SUPATYPE_SHARED_ENV_FILE`), then those
   * `functions env set` gave a self-hosted project (`SUPATYPE_FUNCTION_ENV_FILE`), then
   * `.env.<function>.local`, then the function's own managed values (`fn.<function>.json` beside the managed
   * file, which Supatype Cloud writes), which win over all of those. Shared files are read on every
   * call; per-function files are read before any handler loads and made unreadable to function code.
   *
   * They are here, never in `Deno.env`: that is the worker's one process environment, shared by
   * every call running at once, so a value put there for one function would reach every other.
   */
  readonly env: Readonly<Record<string, string>>
}

/**
 * What the request that started an invocation says, which its calls back into the stack carry on.
 *
 * Here rather than patched onto `globalThis.fetch` per call. That patch was the second global
 * mutation the lock was protecting: two concurrent hooks would patch over each other, and the
 * first to finish would restore the other's patch.
 */
export interface InboundCall {
  /** The hook-depth header to carry onto outbound calls, when this invocation is a hook. */
  readonly hookDepth: string | null
  /** The end user's address (`St-Forwarded-For`, else `X-Real-IP`), or null when the request had none. */
  readonly clientAddress: string | null
}

/** The parts the worker needs internally but a handler has no use for. */
interface InvocationStore extends InboundCall {
  readonly context: FunctionContext
}

const store = new AsyncLocalStorage<InvocationStore>()

/** Run an invocation with its context available to everything it calls. */
export function runInvocation<T>(
  context: FunctionContext,
  inbound: InboundCall,
  run: () => Promise<T>,
): Promise<T> {
  return store.run({ context, ...inbound }, run)
}

/** The invocation being served on this call stack, or undefined outside one. */
export function currentInvocation(): FunctionContext | undefined {
  return store.getStore()?.context
}

/** What the request being served says, or undefined outside an invocation. */
export function currentCall(): InboundCall | undefined {
  const current = store.getStore()
  return current === undefined ? undefined : { hookDepth: current.hookDepth, clientAddress: current.clientAddress }
}
