/** Where the app builder templates and the skill it reads live, and how their tests walk them. */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"

export const ROOT = join(import.meta.dirname, "..", "..", "..", "..")
export const TEMPLATES = join(ROOT, "templates", "builder")
export const SKILL = join(ROOT, "skills", "supatype")
export const TARGETS = ["web-app", "brochure", "mobile"]

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * A template's own module that imports nothing. It is not imported by its path: that reads the template's
 * tsconfig, which extends a package only an installed template has.
 */
export async function loadTemplateModule(target: string, path: string): Promise<unknown> {
  const source = readFileSync(join(TEMPLATES, target, path), "utf8")
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } })
  const loaded: unknown = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`)
  return loaded
}

/** Folders that are installed or built rather than written. */
const BUILT = new Set(["node_modules", "dist", ".astro", ".expo"])

/** Every file under `folder` whose path `wanted` matches, leaving installed and built folders out. */
export function files(folder: string, wanted: RegExp): string[] {
  return readdirSync(folder).flatMap((name) => {
    if (BUILT.has(name)) return []
    const path = join(folder, name)
    if (statSync(path).isDirectory()) return files(path, wanted)
    return wanted.test(path) ? [path] : []
  })
}
