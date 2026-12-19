import { describe, expect, it } from "vitest"
import { webhookSecretNamesFromMaps } from "../src/integrations/deploy-maps.js"

describe("webhook secret names for the server environment", () => {
  it("collects both the signing secret and an env-held URL, once each and sorted", () => {
    const names = webhookSecretNamesFromMaps({
      posts: {
        postEvents: {
          model: "Post",
          events: ["create"],
          url: { env: "POST_WEBHOOK_URL" },
          secret: { env: "POST_WEBHOOK_SECRET" },
        },
        literal: {
          model: "Post",
          events: ["delete"],
          url: "https://example.com/hook",
          secret: { env: "POST_WEBHOOK_SECRET" },
        },
      },
    })
    expect(names).toEqual(["POST_WEBHOOK_SECRET", "POST_WEBHOOK_URL"])
  })

  it("is empty when no webhook uses an environment variable", () => {
    expect(webhookSecretNamesFromMaps({})).toEqual([])
    expect(webhookSecretNamesFromMaps(undefined)).toEqual([])
    expect(
      webhookSecretNamesFromMaps({ posts: { x: { model: "Post", events: ["create"], url: "https://example.com", secret: { env: "S" } } } }),
    ).toEqual(["S"])
  })
})
