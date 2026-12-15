/**
 * Moving a finished build to the mounted output volume. Only regular files and directories are
 * copied: symlinks and special files in build output are refused, and dependency or VCS folders
 * are left out so a static root build never ships them.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, rmSync } from "node:fs"
import { basename, join, resolve } from "node:path"

const SKIPPED = new Set(["node_modules", ".git", ".supatype"])

function clearDirectory(dir: string): void {
  mkdirSync(dir, { recursive: true })
  for (const entry of readdirSync(dir)) rmSync(join(dir, entry), { recursive: true, force: true })
}

function copyEntry(source: string, target: string): void {
  const stats = lstatSync(source)
  if (stats.isSymbolicLink()) throw new Error(`${source}: build output may not contain symlinks`)
  if (stats.isDirectory()) {
    if (SKIPPED.has(basename(source))) return
    mkdirSync(target, { recursive: true })
    for (const entry of readdirSync(source)) copyEntry(join(source, entry), join(target, entry))
    return
  }
  if (!stats.isFile()) throw new Error(`${source}: build output holds a special file`)
  copyFileSync(source, target)
}

/** Replaces `outputDir` with a copy of `sourceDir`. Refuses when the two are the same directory. */
export function copyBuildOutput(sourceDir: string, outputDir: string): void {
  const source = resolve(sourceDir)
  const target = resolve(outputDir)
  if (!existsSync(source) || !lstatSync(source).isDirectory()) throw new Error(`build output directory not found: ${sourceDir}`)
  if (source === target) throw new Error("the output directory may not be the build output directory itself")
  clearDirectory(target)
  for (const entry of readdirSync(source)) copyEntry(join(source, entry), join(target, entry))
}
