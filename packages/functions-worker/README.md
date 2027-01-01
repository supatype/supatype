# Supatype functions-worker

External Deno runtime for edge functions. **supatype-server** proxies `/functions/v1` here when `SUPATYPE_FUNCTIONS_WORKER_URL` is set (self-host Compose, managed cloud).

## Runtime layer

All host operations the worker needs are behind the contract in `runtime.ts`, with the Deno adapter in `runtime-deno.ts`: process environment, filesystem, read permissions, the HTTP listener, signals and exit, stdout, main-module detection and module loading. Shared worker modules import only that contract and never name `Deno`, so another host (Node, Bun) is one adapter module and the selection in `runtime.ts`. Request and Response, fetch, streams, timers, structured logging, error answers, usage metrics and handler loading are shared modules built on Web APIs and the contract. The adapter binds host functions before any function code is imported and returns a frozen object, so function code sharing the process cannot replace the worker's own host operations. `tests/runtime.test.ts` covers the contract and keeps shared modules free of `Deno` references.

## Isolation modes

| `SUPATYPE_FUNCTION_NAME` | Behaviour |
|--------------------------|-----------|
| unset | **Per-project**, discover and serve all handlers under `SUPATYPE_FUNCTIONS_ROOT` |
| set | **Per-function**, load only that handler (shared pool / dedicated single-function workers) |

`supatype dev` on the Docker provider (the default) runs this image, as self-host Compose does. Only the native provider (`provider: "native"`) runs functions in a Deno subprocess started by the server instead.

## Environment

| Variable | Required | Description |
|----------|----------|-------------|
| `SUPATYPE_FUNCTIONS_ROOT` | yes | Directory of function sources (e.g. `/project/functions`) |
| `PORT` | no | Listen port (default `8001`) |
| `SUPATYPE_FUNCTION_NAME` | no | Single-function mode |
| `SUPATYPE_WORKER_SECRET` | for hooks, `_logs`, `_functions` | The project's secret for the routes only the platform calls (`hooks` and every `_` route but `_health`). It is never sent: the caller signs each call with it in `X-Supatype-Worker-Signature` (`call-signature.ts`), which is good once, within 60 seconds, for one method, path and query, and does not cover the body. Without a good signature, or with no secret configured, they answer `503` `worker_secret_required`. The secret is taken out of the environment before any handler is imported, and the signature off the request before any handler runs. Under `deno run --watch` a reload therefore needs a new process (`SUPATYPE_WORKER_RESTART_TOKEN`) |
| `SUPATYPE_WORKER_RESTART_TOKEN` | no | For whoever runs the worker under `deno run --watch`: a random value, new for each process. When a file changes, the worker prints a line of `supatype:restart-worker`, a space and this value, and must then be ended and started again, as the server and `supatype functions serve` do (`restart-request.ts`). Unset, it asks for nothing, and must be started again by hand |
| `SUPATYPE_PROJECT_DIR` | no | Read by `entrypoint.sh`: a project mounted whole (the self-host stack sets `/project`). Its root `.env*` files and the CLI's credentials under `.supatype/`, and links leading to them, are denied to function code (`read-denials.ts`, `--deny-read`). By path only: see that file for what is not covered. Set or not, `/proc` and `/sys` are denied: `/proc` shows the environment the worker was started with |
| `SUPATYPE_URL` | no | **In-compose:** `http://kong:8100` (Docker DNS, Kong's worker listener: port 8000 strips the forwarding headers the worker adds). Do not inject the public/host gateway URL, `localhost` inside the container cannot reach Kong on the host. Use for server-side `fetch` / `createClient`. Handed to every function as `ctx.url`. |
| `SUPATYPE_INTERNAL_URL` | no | Same as `SUPATYPE_URL` in Compose (`http://kong:8100`) |
| `SUPATYPE_PUBLIC_URL` | no | The project's public address, the gateway URL a browser or an app uses. Handed to every function as `ctx.publicUrl`, for links you give to people. Compose sets it from `API_EXTERNAL_URL`, the address the server is told is its own. Unset, `ctx.publicUrl` falls back to `ctx.url` and the worker logs one warning at start |
| `SUPATYPE_ANON_KEY`, `SUPATYPE_SERVICE_ROLE_KEY` | no | Injected per invocation when set |
| `SITE_URL` | no | Public site URL for browser-facing links (not the same as `SUPATYPE_URL`) |
| `SUPATYPE_DB_URL` | no | Handed to every function as `ctx.dbUrl`. Off by default; Compose sets it from the project's `SUPATYPE_FUNCTIONS_DB_URL`. See [Direct database access](#direct-database-access-ctxdburl) |
| `SUPATYPE_FUNCTION_TIMEOUT_MS` | no | Whole-call deadline in ms. Past it the handler's `req.signal` aborts and the answer is `504` `{ "error": "function_timeout", "code": "function_timeout", "message" }`; a streamed response that has started is ended instead. Unset: no limit |
| `SUPATYPE_FUNCTION_FIRST_BYTE_MS` | no | The handler must return its `Response` within this many ms, else `504` `function_timeout`. Does not cut a response that has started. Unset: no limit |
| `SUPATYPE_FUNCTION_MEMORY_MB` | no | Memory per function in MB (V8 heap, plus ArrayBuffers). A function past it is stopped and its call answers `546` `{ "error": "WORKER_LIMIT", "code": "worker_limit", "reason": "memory" }`; other functions keep answering. Setting this or either CPU variable runs every function in its own isolate (a `node:worker_threads` Worker, spawned on the first call and kept warm). Unset: no limit |
| `SUPATYPE_FUNCTION_CPU_SOFT_MS` | no | CPU ms, accumulated over an isolate's life, after which it is retired: calls in flight finish, the next call gets a fresh isolate. Unset: none |
| `SUPATYPE_FUNCTION_CPU_HARD_MS` | no | CPU ms one call may use. The isolate is stopped once one of the calls in flight must have used that much itself (`shared-cpu.ts`), and at five times it whatever is in flight: its calls answer `546` with `"reason": "cpu"`, and a body being streamed errors. A soft value above this is lowered to it, and with no soft value the isolate is retired at this one. Unset: none |
| `SUPATYPE_FUNCTIONS_WORKER_CORES` | no | CPU cores the container may use, rounded up to a whole number: the most copies (isolates) kept busy at once, of all functions together. Needs `SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB` and one of the three isolate variables. Unset: one copy |
| `SUPATYPE_FUNCTIONS_WORKER_MEMORY_MB` | no | The container's memory limit in MB. Another copy starts only while every isolate could grow to `SUPATYPE_FUNCTION_MEMORY_MB` (256 when unset) within 90% of this. Past 95% every copy past a function's first is stopped, and its calls answer `546` with `"reason": "memory"`. Unset: one copy |
| `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, and Deno's certificate settings (`network-env.ts` lists them) | no | Read by Deno itself for every request a function makes. With an isolate per function they are settled when the worker starts: `entrypoint.sh` and `supatype functions serve` pass their names in `--ignore-env` and their values in `SUPATYPE_NETWORK_ENV`, and each isolate finds those values in its own `process.env`. `Deno.env` does not show them there |
| `FUNCTIONS_HEAP_MB` | no | Read by `entrypoint.sh`, not by the worker: becomes `deno run --v8-flags=--max-old-space-size=<n>`. Unset: no flag. Not a positive whole number: the container exits 64 at start |

With none of the three isolate variables set, functions run in the worker's own process, as before (self-host, native dev). With any set, each function runs in an isolate: about 85 ms on a function's first call and after each recycle, about 1 ms on every call, about 11 MB of memory and one thread per warm function. Logging, the `_logs` tail, `ctx`, the stack `fetch` patch and streaming bodies work inside an isolate as they do in-process; module state and globals are per isolate, and an isolate has the worker's permissions. Memory outside the heap is read from reports every 50 ms, so ArrayBuffers allocated and freed within one tick are not seen. A stopped isolate can hold about 275 MB of the container until the memory is reused, so size the container for the functions that can hit the limit together. The Deno 2.9.8 behaviour the memory limit works around is pinned by `tests/isolate-deno-oom.test.ts`.

A function's isolates are its copies (`copies.ts`, `isolate-pool.ts`). It starts with one. When a call finds every copy busy, which is having calls and computing for over 70% of the last 200 ms, another starts, one at a time, while the busy copies of all functions are fewer than the container's cores and there is room for every isolate, of any function, to grow to its memory limit. Calls that wait do not make a copy busy. A call goes to the copy with the fewest calls, one that has answered nothing for 500 ms after the others, and waits for a copy to load only when no other has loaded. A copy past the first stops after 60 s without a call. One is also stopped, once its calls have finished, when that room is gone, when more copies than cores have been busy for 3 s, and all of them when another function has to start and there is no room for it. A copy told to stop is not kept by a call that never settles: a call whose caller has gone is dropped after 5 s, and past the longest a call may take the copy is ended whatever it does. After an extra copy will not load, or has to make room, its function gets no other for 60 s. Silence counts as CPU only as far as the process used CPU no isolate reported (`silent-cpu.ts`), and once loaded at least a fifth of it: an isolate silent for T ms is charged max(T/5, min(T, CPU the process used that no isolate reported)), or all of T when process CPU cannot be read. Async waiting does not make an isolate silent, because its event loop keeps answering pings. Code that holds the thread without computing, such as a synchronous lock wait or `Atomics.wait`, cannot answer and is charged at least a fifth of its blocked time toward both CPU limits, so a lone blocked call reaches a hard limit after about five times the limit in silence. That floor is accounting, not a timeout; use `SUPATYPE_FUNCTION_TIMEOUT_MS`, `SUPATYPE_FUNCTION_FIRST_BYTE_MS` or the health probe for wall-clock limits. Loading is charged whole. The size is told, not detected: under gVisor the machine's cores show instead of the container's share, and Deno does not give the memory limit without `--allow-sys`.

With isolates enabled, the worker reads the files under `SUPATYPE_FUNCTIONS_ROOT` and `SUPATYPE_HOOKS_ROOT` once when it starts and serves every copy from that snapshot (`source-snapshot.ts`), so a later copy in the same pod runs the code the worker started with. A new deployment starts a new worker, which reads the new files. TypeScript is transformed when captured; `.cjs` and `.cts` keep CommonJS semantics; `.json` stays JSON. `.tsx` and `.jsx` are kept as raw text and verified against the disk copy before Deno's native transform runs, so a changed `.tsx` or `.jsx` file is refused by a later copy rather than run as new code. A file under either root that was not captured when the worker started, could not be read, or did not parse is refused with a clear error instead of falling back to disk. Files outside those roots, such as a shared module elsewhere in the project, still load from disk and are not part of the snapshot. Hidden files (including env files), binary assets and `node_modules` are not captured; importing one under a root is refused. A snapshot holds at most 4096 captured files and 16 MiB of source; past either limit the worker fails at start rather than load mixed versions. It keeps at most 256 failure reasons; files past that are still refused as uncaptured. The worker logs the snapshot's file count and bytes at startup. Each isolate receives a structured clone of the snapshot in its `workerData`: measured on Deno 2.9.8, a 1 MiB snapshot added about 0.9 MiB of heap to an isolate and no clear startup time beyond noise, while a 4 MiB snapshot added about 5 MiB and about 4 ms. On a runtime without `node:module.registerHooks` or `stripTypeScriptTypes` the worker logs a warning and isolates load from disk. In-process mode (no isolate variables set) does not take a snapshot.

`GET /_health` (also `/functions/v1/_health`) answers `200` from the worker's own event loop and is reserved, so no function can claim it. A handler that blocks the loop (`while (true) {}`) leaves it unanswered, and a Kubernetes liveness probe on it restarts the worker. Timers cannot interrupt such a handler, which is why the probe is the answer to it.

Per-function env files: `{root}/.env.{name}.local`; shared: `{root}/.env.local`. Per-function files and the service-role key file are read before any handler loads and kept in the worker supervisor only: the self-host image and CLI deny them and pass their values in a startup snapshot, and Cloud revokes read access to its env directory after reading it. Shared env files stay live on self-host. A per-function env change is seen on the next worker start or Cloud deployment roll.

Before any function is imported the worker deletes every other variable from its environment, so
function code finds only the worker's settings, `DENO_*` and what the OS needs (the list is
`env-allowlist.ts`). A launcher that passes more, as native `supatype dev` once passed the server's
whole environment, cannot widen what a function reads through `Deno.env`.

Tests: `deno task test` starts this worker as the image does and reads a function's context back over HTTP.

## Direct database access (`ctx.dbUrl`)

A function can be given a raw Postgres connection URL as `ctx.dbUrl`. It is **off by default**: the
field is undefined unless the operator sets `SUPATYPE_FUNCTIONS_DB_URL` in the project's `.env`.
Compose passes that value to this worker as `SUPATYPE_DB_URL`, and when the URL names the stack's
`db` service the worker also joins the `functions-db` network so it can reach Postgres. It is a
separate variable from the project's `DATABASE_URL` on purpose, so handing functions a database
connection is a decision rather than a default.

What it is not: a request through the API. It connects as whatever role the URL names, so the schema's row rules and field
masking apply for that role, and a superuser or `BYPASSRLS` role skips both. With the admin URL
(`supatype_admin`, the one in `DATABASE_URL`) a function reads and writes every row and every
column of every table, whatever the schema says. Every function in the project receives it, and a
function is a public endpoint.

Use a least-privilege role granted only what the functions need, never the admin URL:

```sql
-- Run once as the admin, e.g. psql "$DATABASE_URL"
CREATE ROLE functions_reader LOGIN PASSWORD 'a-long-random-password';
GRANT USAGE ON SCHEMA public TO functions_reader;
GRANT SELECT ON public.orders TO functions_reader;
```

```bash
# .env (the host is the compose service name, `db`)
SUPATYPE_FUNCTIONS_DB_URL=postgresql://functions_reader:a-long-random-password@db:5432/my-project
```

The last path segment is the database name: the `POSTGRES_DB` value in the project's `.env` (`supatype init` sets it to the project name), not a fixed string.

Then run `supatype self-host compose up -d` (it renders the file again), or restart
`supatype dev`. In the function, treat the URL as a credential: never return it or log it.

Drivers verified against a live Postgres on this image's Deno (2.9.8): `npm:postgres` (latest),
`npm:postgres@3.4.5` and `npm:pg`. `npm:postgres` 4.0 and later fails on Deno before 2.8 with
`Not implemented: LibuvStreamWrap.prototype.useUserBuffer` (or `socket._handle.useUserBuffer is not a
function`), and every 3.4 release runs there, so an older image needs `npm:postgres@3.4.5`.

```ts
import postgres from "npm:postgres@3.4.5"
import type { FunctionContext } from "../_shared/context.ts"

export default async function handler(_req: Request, ctx: FunctionContext): Promise<Response> {
  if (ctx.dbUrl === undefined) return new Response("No database URL configured", { status: 501 })
  const sql = postgres(ctx.dbUrl, { max: 1 })
  try {
    const [row] = await sql`select count(*)::int as orders from public.orders`
    return Response.json(row)
  } finally {
    await sql.end()
  }
}
```

## Build

```bash
docker build -t supatype/functions-worker:latest packages/functions-worker
```
