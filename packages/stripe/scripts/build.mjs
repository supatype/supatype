// The app-side modules are compiled by tsc. Each handler is bundled on its own, because Supatype Cloud
// runs a hook or function as one module: only the project's generated adapter may stay an import.
import { execFileSync } from "node:child_process"
import { readdirSync, rmSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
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

rmSync(join(root, "dist"), { recursive: true, force: true })
const tsc = createRequire(import.meta.url).resolve("typescript/bin/tsc")
execFileSync(process.execPath, [tsc, "--project", join(root, "tsconfig.build.json")], { stdio: "inherit" })
await Promise.all([bundle("hooks"), bundle("functions")])
