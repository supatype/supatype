import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { manifestMaps } from "../src/manifest-maps.js"
import { manifestWebhooks, webhookSecretNames } from "../src/model-webhooks.js"
import { extractSchemaAstFromTypes } from "../src/type-extractor.js"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function extract(body: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-webhooks-"))
  dirs.push(dir)
  const schemaPath = join(dir, "schema.ts")
  writeFileSync(
    schemaPath,
    `import type { Model, UUID, Public } from "@supatype/types"\n\n${body}\n`,
    "utf8",
  )
  return extractSchemaAstFromTypes(schemaPath, dir)
}

const model = (webhooks: string): string => `
export type Post = Model<{
  id: UUID
  title: string
}, {
  access: { read: Public }
  webhooks: ${webhooks}
}>`

const webhooksOf = (ast: ReturnType<typeof extractSchemaAstFromTypes>): unknown =>
  ast?.models[0]?.annotations.platform.webhooks

describe("reading a webhooks block", () => {
  it("carries each declaration through to the AST", () => {
    const ast = extract(
      model(`{
        postEvents: {
          on: ["create", "update"]
          url: "https://example.com/hooks/posts"
          secret: "env(POST_WEBHOOK_SECRET)"
        }
      }`),
    )
    expect(webhooksOf(ast)).toEqual({
      postEvents: {
        on: ["create", "update"],
        url: "https://example.com/hooks/posts",
        secret: "env(POST_WEBHOOK_SECRET)",
      },
    })
  })

  it("accepts a URL held in an environment variable", () => {
    const ast = extract(
      model(`{ postEvents: { on: ["delete"]; url: "env(POST_WEBHOOK_URL)"; secret: "env(POST_WEBHOOK_SECRET)" } }`),
    )
    expect(webhooksOf(ast)).toEqual({
      postEvents: { on: ["delete"], url: "env(POST_WEBHOOK_URL)", secret: "env(POST_WEBHOOK_SECRET)" },
    })
  })
})

describe("refusing what push cannot serve", () => {
  it("refuses a secret written as a value", () => {
    expect(() =>
      extract(model(`{ postEvents: { on: ["create"]; url: "https://example.com/h"; secret: "whsec_abc" } }`)),
    ).toThrow('`webhooks.postEvents.secret` must name an environment variable')
  })

  it("refuses a non-https URL and an unknown event", () => {
    expect(() =>
      extract(model(`{ postEvents: { on: ["create"]; url: "http://example.com/h"; secret: "env(S)" } }`)),
    ).toThrow("must be an https URL")
    expect(() =>
      extract(model(`{ postEvents: { on: ["created"]; url: "https://example.com/h"; secret: "env(S)" } }`)),
    ).toThrow('names "created"')
  })

  it("refuses an empty event list, an unknown setting and an empty block", () => {
    expect(() =>
      extract(model(`{ postEvents: { on: []; url: "https://example.com/h"; secret: "env(S)" } }`)),
    ).toThrow("must name at least one")
    expect(() =>
      extract(model(`{ postEvents: { on: ["create"]; url: "https://example.com/h"; secret: "env(S)"; retries: 3 } }`)),
    ).toThrow("`webhooks.postEvents.retries` is not a setting")
    expect(() => extract(model(`{}`))).toThrow("names no webhook")
  })

  it("refuses the same webhook name on two models", () => {
    const astBody = `
      export type A = Model<{ id: UUID }, { webhooks: { shared: { on: ["create"]; url: "https://example.com/a"; secret: "env(S)" } } }>
      export type B = Model<{ id: UUID }, { webhooks: { shared: { on: ["update"]; url: "https://example.com/b"; secret: "env(S)" } } }>
    `
    expect(() => extract(astBody)).toThrow('Webhooks must have unique names across models: "shared"')
  })
})

describe("the webhooks manifest map", () => {
  it("is keyed by table and webhook name with secrets as env names", () => {
    const ast = extract(
      model(`{
        postEvents: {
          on: ["create", "update", "delete"]
          url: "env(POST_WEBHOOK_URL)"
          secret: "env(POST_WEBHOOK_SECRET)"
        }
      }`),
    )
    expect(manifestMaps(ast, {}).webhooks).toEqual({
      post: {
        postEvents: {
          model: "Post",
          events: ["create", "update", "delete"],
          url: { env: "POST_WEBHOOK_URL" },
          secret: { env: "POST_WEBHOOK_SECRET" },
        },
      },
    })
    expect(webhookSecretNames(ast)).toEqual(["POST_WEBHOOK_SECRET", "POST_WEBHOOK_URL"])
  })

  it("is empty for a schema with no declaration and skips malformed AST entries", () => {
    const ast = extract(`export type Post = Model<{ id: UUID }, { access: { read: Public } }>`)
    expect(manifestMaps(ast, {}).webhooks).toEqual({})
    expect(manifestWebhooks({ models: [{ name: "Bad", annotations: { platform: { webhooks: { x: 5 } } } }] })).toEqual({})
  })
})
