/**
 * The packages an app builder refuses (skills/supatype/refused-packages.yaml): each one names the
 * platform feature to use instead. `@scope/*` and `name/*` match by prefix, anything else exactly.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { parse } from "yaml"
import { files, isRecord, SKILL, TEMPLATES } from "./support/builder-templates.js"

const MATCH = /^(@[a-z0-9][\w.-]*\/(\*|[\w.-]+(\/\*)?)|[a-z0-9][\w.-]*(\/\*)?)$/

interface Rule {
  match: string
  instead: string
}

function listAt(path: string, key: string): Record<string, unknown>[] {
  const document: unknown = parse(readFileSync(path, "utf8"))
  const list = isRecord(document) ? document[key] : undefined
  if (!Array.isArray(list) || !list.every(isRecord)) throw new Error(`${path} has no ${key} list`)
  return list
}

const RULES: Rule[] = listAt(join(SKILL, "refused-packages.yaml"), "packages").map(({ match, instead }) => {
    if (typeof match !== "string" || typeof instead !== "string") throw new Error(`Bad rule: ${String(match)}`)
    return { match, instead }
  })

const covers = (match: string, name: string): boolean => (match.endsWith("/*") ? name.startsWith(match.slice(0, -1)) : name === match)

const refusedBy = (name: string): Rule | undefined => RULES.find((rule) => covers(rule.match, name))

/** Every package specifier a file imports, including those in a recipe's code blocks. */
const imports = (source: string): string[] =>
  [...source.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\s*\(\s*)["'](?:npm:)?([@a-z][^"'\s]*)["']/g)].map((found) => found[1] ?? "")

function dependencies(path: string): string[] {
  const manifest: unknown = JSON.parse(readFileSync(path, "utf8"))
  if (!isRecord(manifest)) throw new Error(`${path} is not an object`)
  return [manifest["dependencies"], manifest["devDependencies"]].flatMap((group) => (isRecord(group) ? Object.keys(group) : []))
}

/** One or more per kind the list is there to refuse. */
const REFUSED = [
  "@supabase/supabase-js", "@supabase/ssr", "firebase", "firebase/app", "@firebase/firestore", "firebase-admin/auth", "convex",
  "convex/react", "appwrite", "pocketbase", "@nhost/nhost-js", "aws-amplify", "@aws-amplify/ui-react",
  "pg", "postgres", "mysql2", "mongodb", "redis", "@neondatabase/serverless", "@planetscale/database", "@pinecone-database/pinecone",
  "@prisma/client", "prisma", "drizzle-orm", "typeorm", "sequelize", "kysely",
  "next-auth", "@auth/core", "@clerk/clerk-react", "@auth0/auth0-react", "better-auth/react", "passport", "jsonwebtoken", "bcryptjs",
  "@aws-sdk/client-s3", "cloudinary", "uploadthing", "@vercel/blob", "@google-cloud/storage",
  "contentful", "@sanity/client", "sanity", "@storyblok/react", "@tinacms/cli", "@prismicio/client", "@strapi/client",
  "ws", "socket.io-client", "pusher-js", "ably", "partysocket", "@liveblocks/client",
]

/** What the recipes reach for: payments, email and model APIs. */
const ALLOWED = [
  "stripe", "@stripe/stripe-js", "@stripe/react-stripe-js", "@stripe/stripe-react-native",
  "resend", "postmark", "@sendgrid/mail", "mailgun.js", "nodemailer", "@aws-sdk/client-ses",
  "openai", "@anthropic-ai/sdk", "@google/genai", "ai", "@ai-sdk/openai",
  "@supatype/client", "@supatype/ui", "react", "astro", "expo",
]

describe("refused packages", () => {
  it("names a catalog key for each rule, with no rule twice", () => {
    const keys = listAt(join(SKILL, "capabilities.yaml"), "capabilities").map((entry) => entry["key"])
    for (const rule of RULES) {
      expect(rule.match).toMatch(MATCH)
      expect(keys, rule.match).toContain(rule.instead)
    }
    expect(new Set(RULES.map((rule) => rule.match)).size).toBe(RULES.length)
  })

  it.each(REFUSED)("refuses %s", (name) => {
    expect(refusedBy(name)).toBeDefined()
  })

  it.each(ALLOWED)("allows %s", (name) => {
    expect(refusedBy(name)).toBeUndefined()
  })

  it("refuses nothing the templates depend on or import, or the recipes import", () => {
    const used = [...files(TEMPLATES, /(?<!package-lock)\.(tsx?|astro|mjs|js|md|json)$/), ...files(join(SKILL, "references"), /\.md$/)].flatMap((path) => {
      if (path.endsWith("package.json")) return dependencies(path)
      return /\.(tsx?|astro|mjs|js|md)$/.test(path) ? imports(readFileSync(path, "utf8")) : []
    })
    expect(used).toContain("@supatype/client")
    expect(used.filter((name) => refusedBy(name) !== undefined)).toEqual([])
  })
})
