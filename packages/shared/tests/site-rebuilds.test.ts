import { describe, expect, it } from "vitest"
import { isSiteRebuildListing, siteRebuildChangesSummary, siteRebuildTargetWhere } from "../src/site-rebuilds.js"

const listing = (target: unknown): unknown => ({ state: { target, watching: ["Post"], paused: false, nextVisibleAt: null, limitPerHour: 0 }, rebuilds: [] })

describe("the target a rebuild listing reports", () => {
  it("is a GitHub repo, or a webhook's host and the variable its URL is read from, and never a full URL", () => {
    expect(isSiteRebuildListing(listing({ kind: "github", repo: "acme/site" }))).toBe(true)
    expect(isSiteRebuildListing(listing({ kind: "webhook", host: "api.netlify.com" }))).toBe(true)
    expect(isSiteRebuildListing(listing({ kind: "webhook", host: "api.vercel.com", urlEnv: "BUILD_HOOK" }))).toBe(true)
    expect(isSiteRebuildListing(listing({ kind: "webhook", urlEnv: 5 }))).toBe(false)
  })

  it("is worded as the host, with where an env URL is read from", () => {
    expect(siteRebuildTargetWhere({ kind: "github", repo: "acme/site" })).toBe("acme/site")
    expect(siteRebuildTargetWhere({ kind: "webhook", host: "api.netlify.com" })).toBe("api.netlify.com")
    expect(siteRebuildTargetWhere({ kind: "webhook", host: "api.vercel.com", urlEnv: "BUILD_HOOK" })).toBe("api.vercel.com (from env BUILD_HOOK)")
    expect(siteRebuildTargetWhere({ kind: "webhook", urlEnv: "BUILD_HOOK" })).toBe("(from env BUILD_HOOK)")
    expect(siteRebuildTargetWhere({ kind: "webhook" })).toBe("")
    expect(siteRebuildTargetWhere({ kind: "supatype" })).toBe("")
  })
})

describe("the summary of a rebuild's model changes", () => {
  it("lists each model's inserts, updates and deletes, leaves zeros out, and is empty with no changes", () => {
    expect(siteRebuildChangesSummary({ Post: { insert: 3, update: 1, delete: 0 }, Author: { insert: 0, update: 0, delete: 2 } })).toBe("Post +3 ~1, Author -2")
    expect(siteRebuildChangesSummary({})).toBe("")
  })
})
