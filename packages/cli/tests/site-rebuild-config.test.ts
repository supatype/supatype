import { describe, expect, it } from "vitest"
import {
  siteRebuildLines,
  siteRebuildReport,
  siteRebuildSecretNames,
  validateSiteRebuild,
} from "../src/site-rebuild-config.js"

// `build.rebuild.target` says where a content change is sent. The config is committed, so the secret
// is only ever the name of an environment variable, and what push cannot send it refuses by path.

const FILE = "supatype.config.ts"
const github = { kind: "github", repo: "acme/site", token: "env(SITE_GITHUB_TOKEN)" }
const check = (target: unknown): void => validateSiteRebuild({ build: { rebuild: { target } } }, FILE)

describe("validateSiteRebuild", () => {
  it("accepts a github, a webhook and a supatype target", () => {
    expect(() => check(github)).not.toThrow()
    expect(() => check({ ...github, event: "content" })).not.toThrow()
    expect(() => check({ kind: "webhook", url: "https://ci.example.com/hook", secret: "env(HOOK_SECRET)" })).not.toThrow()
    expect(() => check({ kind: "supatype" })).not.toThrow()
    expect(() => validateSiteRebuild({}, FILE)).not.toThrow()
    expect(() => validateSiteRebuild({ build: {} }, FILE)).not.toThrow()
  })

  it("refuses a secret written as a value", () => {
    expect(() => check({ ...github, token: "ghp_abc123" })).toThrow(`${FILE}: build.rebuild.target.token must name an environment variable, not hold the secret`)
    expect(() => check({ kind: "webhook", url: "https://ci.example.com/h", secret: "whsec_abc" })).toThrow("build.rebuild.target.secret must name an environment variable")
    expect(() => check({ ...github, token: undefined })).toThrow("build.rebuild.target.token must name")
  })

  it("refuses a webhook that is not https", () => {
    expect(() => check({ kind: "webhook", url: "http://ci.example.com/h", secret: "env(S)" })).toThrow("build.rebuild.target.url must be an absolute https URL")
    expect(() => check({ kind: "webhook", url: "not a url", secret: "env(S)" })).toThrow("must be an absolute https URL")
  })

  it("accepts a webhook URL held in the environment, since a build hook URL is itself the secret", () => {
    expect(() => check({ kind: "webhook", url: "env(BUILD_HOOK_URL)", secret: "env(HOOK_SECRET)" })).not.toThrow()
  })

  it("refuses a URL that is neither an https URL nor an env reference, and a malformed reference", () => {
    expect(() => check({ kind: "webhook", url: "env(", secret: "env(S)" })).toThrow("build.rebuild.target.url must be an absolute https URL or env(\"NAME\")")
    expect(() => check({ kind: "webhook", url: "env(1BAD)", secret: "env(S)" })).toThrow("build.rebuild.target.url must be an absolute https URL or env(\"NAME\")")
    expect(() => check({ kind: "webhook", url: 5, secret: "env(S)" })).toThrow("build.rebuild.target.url must be an absolute https URL or env(\"NAME\")")
  })

  it("refuses a repository that is not owner/name, and an event it cannot dispatch", () => {
    expect(() => check({ ...github, repo: "acme" })).toThrow('build.rebuild.target.repo must be "owner/name"')
    expect(() => check({ ...github, repo: "https://github.com/acme/site" })).toThrow("build.rebuild.target.repo")
    expect(() => check({ ...github, event: "has space" })).toThrow("build.rebuild.target.event")
  })

  it("refuses an unknown kind, an unknown setting and a block of the wrong shape", () => {
    expect(() => check({ kind: "ftp" })).toThrow('build.rebuild.target.kind must be "github", "webhook" or "supatype"')
    expect(() => check({ ...github, branch: "main" })).toThrow("build.rebuild.target.branch is not a setting")
    expect(() => check({ kind: "supatype", repo: "acme/site" })).toThrow("build.rebuild.target.repo is not a setting (kind)")
    expect(() => check("github")).toThrow("build.rebuild.target must be an object")
    expect(() => validateSiteRebuild({ build: { rebuild: { targets: [] } } }, FILE)).toThrow("build.rebuild.targets is not a setting")
    expect(() => validateSiteRebuild({ build: { rebuild: 3 } }, FILE)).toThrow("build.rebuild must be an object")
  })
})

describe("siteRebuildSecretNames", () => {
  it("names the variable of either kind, and none for a supatype target or no target", () => {
    expect(siteRebuildSecretNames({ build: { rebuild: { target: { kind: "github", repo: "a/b", token: "env(T)" } } } })).toEqual(["T"])
    expect(siteRebuildSecretNames({ build: { rebuild: { target: { kind: "webhook", url: "https://x.test", secret: "env(S)" } } } })).toEqual(["S"])
    expect(siteRebuildSecretNames({ build: { rebuild: { target: { kind: "supatype" } } } })).toEqual([])
    expect(siteRebuildSecretNames({})).toEqual([])
  })

  it("names the variable that holds a webhook's URL as well, after the signing secret", () => {
    expect(siteRebuildSecretNames({ build: { rebuild: { target: { kind: "webhook", url: "env(BUILD_HOOK)", secret: "env(S)" } } } })).toEqual(["S", "BUILD_HOOK"])
  })
})

describe("what doctor says", () => {
  const ast = { models: [{ name: "Post", annotations: { db: { tableName: "posts" }, platform: { site: { rebuild: true } } } }] }
  const target = { build: { rebuild: { target: { kind: "github" as const, repo: "a/b", token: "env(T)" } } } }

  it("says nothing for a project that uses neither half", () => {
    expect(siteRebuildLines(siteRebuildReport({ models: [] }, {}))).toEqual([])
  })

  it("flags a model with no target", () => {
    const lines = siteRebuildLines(siteRebuildReport(ast, {})).join("\n")
    expect(lines).toContain("Models that rebuild the site: Post")
    expect(lines).toContain("No build target is set")
  })

  it("flags a target no model triggers", () => {
    expect(siteRebuildLines(siteRebuildReport({ models: [] }, target)).join("\n")).toContain("no model declares `site")
  })

  it("says where a webhook's URL is read from, and flags the variable when it is not set here", () => {
    const hook = { build: { rebuild: { target: { kind: "webhook" as const, url: "env(BUILD_HOOK)", secret: "env(S)" } } } }
    const set = siteRebuildLines(siteRebuildReport(ast, hook, { BUILD_HOOK: "https://api.netlify.com/build_hooks/x", S: "whsec_x" })).join("\n")
    expect(set).toContain("URL is read from BUILD_HOOK")
    expect(set).not.toContain("✗")
    expect(set).not.toContain("netlify")
    const unset = siteRebuildLines(siteRebuildReport(ast, hook, { S: "whsec_x" })).join("\n")
    expect(unset).toContain("✗ BUILD_HOOK is not set")
  })

  it("is quiet about problems when both halves are there, and points at the test", () => {
    const lines = siteRebuildLines(siteRebuildReport(ast, target)).join("\n")
    expect(lines).not.toContain("✗")
    expect(lines).toContain("supatype site rebuild test")
  })

  it("points a supatype target at source push and rebuild instead of the test request", () => {
    const cloud = { build: { rebuild: { target: { kind: "supatype" as const } } } }
    const lines = siteRebuildLines(siteRebuildReport(ast, cloud, {})).join("\n")
    expect(lines).not.toContain("✗")
    expect(lines).toContain("supatype site source push")
    expect(lines).toContain("supatype site rebuild --wait")
    expect(lines).not.toContain("site rebuild test")
  })
})
