// The app-side modules are compiled by tsc. Each handler is bundled on its own, because Supatype Cloud
// runs a hook or function as one module: only the project's generated adapter may stay an import.
// The integration definition is compiled too, for Cloud's schema compile, which runs no package code.
import { execFileSync } from "node:child_process"
import { readdirSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = fileURLToPath(new URL("..", import.meta.url))
const ADAPTER = "../_supatype/hooks.ts"

const adapterStaysImported = {
  name: "adapter-stays-imported",
  setup(bundle) {
    bundle.onResolve({ filter: /_supatype\/hooks\.ts$/ }, () => ({ path: ADAPTER, external: true }))
  },
}

async function bundle(kind) {
  const from = join(root, "src", kind)
  await build({
    entryPoints: readdirSync(from).map((file) => join(from, file)),
    outdir: join(root, "dist", kind),
    outExtension: { ".js": ".ts" },
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: "es2022",
    charset: "utf8",
    banner: { js: "// @ts-nocheck" },
    plugins: [adapterStaysImported],
    logLevel: "warning",
  })
}

/** `stripe()` as `supatype push` would send it. */
async function writeIntegrations() {
  const { stripe } = await import(pathToFileURL(join(root, "dist", "index.js")).href)
  // The CLI does not export its compiler, so it is taken from beside the entry point it does export.
  const compiler = new URL("./integrations/compile.js", import.meta.resolve("@supatype/cli"))
  const { compileIntegrations } = await import(compiler.href)
  // Through JSON first, which is how the CLI receives a project's definition.
  const definitions = compileIntegrations([JSON.parse(JSON.stringify(stripe()))])
  writeFileSync(join(root, "dist", "integrations.json"), `${JSON.stringify(definitions, null, 2)}\n`)
}

rmSync(join(root, "dist"), { recursive: true, force: true })
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc")
execFileSync(process.execPath, [tsc, "--project", join(root, "tsconfig.build.json")], { stdio: "inherit" })
await Promise.all([bundle("hooks"), bundle("functions")])
await writeIntegrations()
