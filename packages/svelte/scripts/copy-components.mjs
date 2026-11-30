// tsc compiles the .ts files and leaves the .svelte component and its types behind. A Svelte
// package ships its components as source, for the app's own Svelte compiler, so copy them to dist.
import { copyFileSync, readdirSync } from "node:fs"

for (const file of readdirSync("src")) {
  if (file.endsWith(".svelte") || file.endsWith(".svelte.d.ts")) copyFileSync(`src/${file}`, `dist/${file}`)
}
