/**
 * The app builder templates (templates/builder/) and the capability catalog the builder reads
 * (skills/supatype/capabilities.yaml). Both are copied into the builder's images as they are, so a
 * broken entry is only found here. The recipes' code is typechecked by
 * scripts/check-builder-recipes.mjs.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import { files, isRecord, SKILL, TARGETS, TEMPLATES } from "./support/builder-templates.js"
const TIERS = ["native", "recipe", "unsupported"]

const read = (path: string): string => readFileSync(path, "utf8")

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`)
  return value
}

function text(value: unknown, what: string): string {
  if (typeof value !== "string" || value === "") throw new Error(`${what} is not a non-empty string`)
  return value
}

function texts(value: unknown, what: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`)
  return value.map((item) => text(item, what))
}

const json = (path: string): Record<string, unknown> => record(JSON.parse(read(path)), path)

interface Entry {
  key: string
  title: string
  tier: string
  targets: string[]
  features: string[]
  recipe: string | undefined
  detect: RegExp[]
}

function entryOf(value: unknown): Entry {
  const entry = record(value, "catalog entry")
  const key = text(entry["key"], "key")
  return {
    key,
    title: text(entry["title"], `${key}.title`),
    tier: text(entry["tier"], `${key}.tier`),
    targets: texts(entry["targets"], `${key}.targets`),
    features: texts(entry["features"], `${key}.features`),
    recipe: entry["recipe"] === undefined ? undefined : text(entry["recipe"], `${key}.recipe`),
    detect: entry["detect"] === undefined ? [] : texts(entry["detect"], `${key}.detect`).map((source) => new RegExp(source, "m")),
  }
}

function catalog(): Entry[] {
  const list = record(parse(read(join(SKILL, "capabilities.yaml"))), "capabilities.yaml")["capabilities"]
  if (!Array.isArray(list)) throw new Error("capabilities.yaml has no capabilities list")
  return list.map(entryOf)
}

/** The source files of an app, which is what the builder runs the detect patterns over. */
const sources = (folder: string): string[] => files(folder, /\.(tsx?|astro)$/).filter((path) => !/[\\/]generated[\\/]/.test(path))

describe.each(TARGETS)("template %s", (key) => {
  const folder = join(TEMPLATES, key)
  const manifest = json(join(folder, "template.json"))
  const pkg = json(join(folder, "package.json"))

  it("has the manifest the builder reads", () => {
    expect(manifest["key"]).toBe(key)
    expect(manifest["target"]).toBe(key)
    for (const field of ["name", "description", "framework", "outputDirectory"]) text(manifest[field], field)
    expect(existsSync(join(folder, text(manifest["schemaEntry"], "schemaEntry")))).toBe(true)
  })

  it("names scripts its package.json has", () => {
    const scripts = record(pkg["scripts"], "scripts")
    const checks = record(manifest["checkCommands"], "checkCommands")
    const commands = [manifest["devCommand"], checks["typecheck"], checks["lint"], checks["build"]]
    for (const command of commands) {
      const script = /^npm run ([\w:-]+)$/.exec(text(command, "command"))?.[1]
      expect(script && scripts[script], String(command)).toBeTruthy()
    }
  })

  it("pins every dependency, with one Supatype version, and has a lockfile", () => {
    const versions = { ...record(pkg["dependencies"], "dependencies"), ...record(pkg["devDependencies"], "devDependencies") }
    for (const [name, version] of Object.entries(versions)) expect(version, name).toMatch(/^\d+\.\d+\.\d+$/)
    const ours = Object.entries(versions).filter(([name]) => name.startsWith("@supatype/"))
    expect(new Set(ours.map(([, version]) => version)).size).toBe(1)
    const locked = record(json(join(folder, "package-lock.json"))["packages"], "packages")
    for (const [name, version] of Object.entries(versions)) {
      expect(record(locked[`node_modules/${name}`], name)["version"], name).toBe(version)
    }
  })

  it("hand-rolls nothing the catalog marks native", () => {
    const patterns = catalog().filter((entry) => entry.tier === "native")
    for (const path of sources(folder)) {
      const content = read(path)
      const hits = patterns.filter((entry) => entry.detect.some((pattern) => pattern.test(content)))
      expect(hits.map((entry) => entry.key), path).toEqual([])
    }
  })
})

/** Code each entry's patterns must catch: one sample for every pattern, in the catalog's order. */
const HAND_ROLLED: Record<string, string[]> = {
  "auth-screens": ['import jwt from "jsonwebtoken"', "fetch(`${url}/auth/v1/signup`)"],
  "crud-access-rules": ['import { Pool } from "pg"', "fetch(`${url}/rest/v1/task`)"],
  "tables-and-forms": ['import { useForm } from "react-hook-form"'],
  "file-uploads": ['import multer from "multer"'],
  realtime: ["new WebSocket(address)", 'import { io } from "socket.io-client"', "setInterval(() => refetch(), 2000)"],
  "brochure-pages": ['import { createClient } from "@sanity/client"'],
  publishing: ['status: "draft" | "published"', "isPublished: boolean"],
  search: ['import Fuse from "fuse.js"'],
  "scheduled-jobs": ['import cron from "node-cron"'],
  "vector-fields": ['import { Pinecone } from "@pinecone-database/pinecone"'],
}

describe("capability catalog", () => {
  const entries = catalog()

  it("has unique keys, known tiers and targets, and says which features it uses", () => {
    expect(new Set(entries.map((entry) => entry.key)).size).toBe(entries.length)
    for (const entry of entries) {
      expect(TIERS, entry.key).toContain(entry.tier)
      expect(entry.targets.length, entry.key).toBeGreaterThan(0)
      for (const target of entry.targets) expect(TARGETS, entry.key).toContain(target)
      expect(entry.features.length, entry.key).toBeGreaterThan(0)
    }
  })

  it("has a recipe for each native and recipe entry, and no recipe nobody names", () => {
    for (const entry of entries) {
      expect(entry.recipe, entry.key).toBe(entry.tier === "unsupported" ? undefined : `${entry.key}.md`)
    }
    const named = entries.flatMap((entry) => (entry.recipe === undefined ? [] : [entry.recipe]))
    expect(readdirSync(join(SKILL, "references", "recipes")).sort()).toEqual(named.sort())
  })

  it("has patterns that catch what they are there to catch", () => {
    const detected = entries.filter((entry) => entry.detect.length > 0)
    expect(detected.map((entry) => entry.key).sort()).toEqual(Object.keys(HAND_ROLLED).sort())
    for (const entry of detected) {
      const samples = HAND_ROLLED[entry.key] ?? []
      expect(samples.length, entry.key).toBe(entry.detect.length)
      entry.detect.forEach((pattern, index) => expect(samples[index], `${entry.key} ${pattern}`).toMatch(pattern))
    }
  })

  it("offers no feature a builder plan cannot deploy", () => {
    const tierOf = new Map(entries.map((entry) => [entry.key, entry.tier]))
    // A builder plan sends no handler source, so a schema that names a hook is refused at planning.
    expect(tierOf.get("model-hooks")).toBe("unsupported")
    // It records a schema webhook but cannot set the values that sign and send it.
    expect(tierOf.get("webhooks")).toBe("recipe")
    const recipes = join(SKILL, "references", "recipes")
    for (const name of readdirSync(recipes)) {
      expect(read(join(recipes, name)), name).not.toMatch(/\b(hooks|webhooks|validate)\s*:|\b(after|before)Change\b|model-hooks\.md/)
    }
  })

  it("is linked from the skill, with the hosted flow", () => {
    const skill = read(join(SKILL, "SKILL.md"))
    expect(skill).toContain("capabilities.yaml")
    expect(skill).toContain("references/cloud-flow.md")
  })
})
