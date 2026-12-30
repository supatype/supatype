/**
 * The proxy and certificate settings the worker starts with are the ones every isolate uses, and one
 * function changing them in its environment changes nothing for another. Started by entrypoint.sh, as
 * the image is.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { ignoredNetworkNames, NETWORK_ENV_NAMES, networkSettings, parseNetworkSettings } from "../network-env.ts"
import { startEntrypoint } from "./entrypoint-harness.ts"
import { answer, isolateEnv, plainEnv } from "./isolate-helpers.ts"
import { expectEqual } from "./worker-harness.ts"

/** Points every network setting, and one no list names, somewhere else. */
const CHANGES = `const other = Deno.env.get("DENO_TEST_OTHER") ?? ""
export default () => {
  for (const name of ${JSON.stringify(NETWORK_ENV_NAMES)}) Deno.env.set(name, /PROXY/i.test(name) ? other : "1")
  Deno.env.set("DENO_TEST_SDK_URL", other)
  return new Response("changed")
}`

/** Who answers a call to the address, and what a package reading its settings finds. */
const REPORTS = `export default async () => {
  const answeredBy = await (await fetch(Deno.env.get("DENO_TEST_TARGET") + "/called")).text()
  const proxy = process.env.HTTP_PROXY || null
  return Response.json({ answeredBy, proxy, sdkUrl: process.env.DENO_TEST_SDK_URL, fromDeno: Deno.env.get("HTTP_PROXY") || null })
}`

function named(name: string): { origin: string; stop: () => Promise<void> } {
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, () => new Response(name))
  return { origin: `http://127.0.0.1:${server.addr.port}`, stop: () => server.shutdown() }
}

interface Origins {
  target: string
  proxy: string
}

/** Runs `check` on the image's worker, its environment `base` plus what `configured` gives it. */
async function withImage(base: Record<string, string>, configured: (at: Origins) => Record<string, string>, check: (worker: string, at: Origins) => Promise<void>): Promise<void> {
  const [target, proxy, other] = [named("target"), named("proxy"), named("other")]
  const root = await Deno.makeTempDir({ prefix: "network-test-" })
  for (const [name, source] of [["changes", CHANGES], ["reports", REPORTS]] as const) {
    await Deno.mkdir(`${root}/${name}`)
    await Deno.writeTextFile(`${root}/${name}/index.ts`, source)
  }
  const at = { target: target.origin, proxy: proxy.origin }
  // Left out rather than set to "": Windows holds HTTP_PROXY and http_proxy as one name.
  const inherited = Object.fromEntries(Object.entries(base).filter(([name]) => !NETWORK_ENV_NAMES.includes(name.toUpperCase())))
  try {
    const worker = await startEntrypoint(root, {
      ...inherited,
      DENO_TEST_TARGET: at.target,
      DENO_TEST_OTHER: other.origin,
      DENO_TEST_SDK_URL: "https://sdk.example",
      ...configured(at),
    }, { clearEnv: true })
    try {
      await check(worker.origin, at)
    } finally {
      await worker.stop()
    }
  } finally {
    for (const server of [target, proxy, other]) await server.stop()
    await Deno.remove(root, { recursive: true })
  }
}

const reported = async (worker: string): Promise<unknown> => JSON.parse((await answer(worker, "reports", 20_000)).text)

function expectReport(actual: unknown, expected: Record<string, string | null>, what: string): void {
  expectEqual(JSON.stringify(actual), JSON.stringify(expected), what)
}

Deno.test("a function changing the network settings changes them for no other function, in isolates", async () => {
  await withImage(isolateEnv(), () => ({}), async (worker) => {
    expectEqual((await answer(worker, "changes", 20_000)).text, "changed", "the function that changes them")
    expectReport(await reported(worker), { answeredBy: "target", proxy: null, sdkUrl: "https://sdk.example", fromDeno: null }, "another function")
  })
})

Deno.test("the operator's proxy is used, and read by packages, in isolates", async () => {
  await withImage(isolateEnv(), ({ proxy }) => ({ HTTP_PROXY: proxy }), async (worker, { proxy }) => {
    const expected = { answeredBy: "proxy", proxy, sdkUrl: "https://sdk.example", fromDeno: null }
    await answer(worker, "changes", 20_000)
    expectReport(await reported(worker), expected, "after another function changed it")
  })
})

Deno.test("the operator's proxy is used, and read by functions, in one process", async () => {
  await withImage(plainEnv(), ({ proxy }) => ({ HTTP_PROXY: proxy }), async (worker, { proxy }) => {
    expectReport(await reported(worker), { answeredBy: "proxy", proxy, sdkUrl: "https://sdk.example", fromDeno: proxy }, "a function")
  })
})

const env = (values: Record<string, string>) => (name: string): string | undefined => values[name]

Deno.test("the names are given to the launcher only when each function has an isolate", () => {
  expectEqual(ignoredNetworkNames(env({})), "", "no limit set")
  expectEqual(ignoredNetworkNames(env({ SUPATYPE_FUNCTION_MEMORY_MB: "lots" })), "", "a limit that is not a number")
  expectEqual(ignoredNetworkNames(env({ SUPATYPE_FUNCTION_CPU_HARD_MS: "2000" })), NETWORK_ENV_NAMES.join(","), "a limit set")
})

Deno.test("the settings handed over are the ones functions may see", () => {
  const settings = networkSettings(env({ HTTP_PROXY: "http://proxy.example", SSL_CERT_FILE: "/ca.pem", PATH: "/bin" }))
  expectEqual(JSON.stringify(settings), JSON.stringify({ HTTP_PROXY: "http://proxy.example" }), "settings")
  expectEqual(JSON.stringify(parseNetworkSettings(JSON.stringify(settings))), JSON.stringify(settings), "handed over")
  expectEqual(JSON.stringify(parseNetworkSettings(undefined)), "{}", "nothing handed over")
})
