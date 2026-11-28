#!/usr/bin/env node
// Embeds docs/llms-full.txt in the CLI as a generated TypeScript module.
//
//   node scripts/llms-docs.mjs generate [--check]
//
// The released CLI is one compiled binary, so `supatype mcp`'s search_docs cannot read the docs
// from a file beside it. `--check` writes nothing and exits non-zero when the committed module no
// longer matches the docs.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..")
const SOURCE = join(ROOT, "docs", "llms-full.txt")
const GENERATED = join(ROOT, "packages", "cli", "src", "generated", "llms-docs.ts")

function die(message) {
  console.error(`llms-docs: ${message}`)
  process.exit(1)
}

/** The text of a file with LF line endings. */
function lf(text) {
  return text.replace(/\r\n/g, "\n")
}

function render(text) {
  return [
    "// Generated from docs/llms-full.txt by scripts/llms-docs.mjs. Do not edit: the CLI's build",
    "// regenerates it, and `supatype mcp`'s search_docs reads this text because a compiled binary",
    "// has no docs file beside it.",
    `export const LLMS_FULL_TEXT = ${JSON.stringify(text)}`,
    "",
  ].join("\n")
}

function readText(path) {
  try {
    return lf(readFileSync(path, "utf8"))
  } catch {
    return ""
  }
}

function generate(check) {
  const source = readText(SOURCE)
  if (source === "") die(`${SOURCE} is missing or empty`)
  const text = render(source)
  if (readText(GENERATED) === text) return
  if (check) die(`${GENERATED} is stale: run 'node scripts/llms-docs.mjs generate'`)
  mkdirSync(dirname(GENERATED), { recursive: true })
  writeFileSync(GENERATED, text, "utf8")
}

const [command, ...args] = process.argv.slice(2)
if (command === "generate") generate(args[0] === "--check")
else die("usage: llms-docs.mjs generate [--check]")
