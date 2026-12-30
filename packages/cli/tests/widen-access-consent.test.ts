import { afterEach, describe, expect, it, vi } from "vitest"
import { EngineError, type DiffResult } from "../src/engine-client.js"
import { pushProject, type PushDeps } from "../src/push-project.js"
import { projectConfig } from "./support/project-config.js"
import { emptyAst } from "./support/schema-ast.js"

/**
 * The engine refuses, without `force`, a push that lets a role do more on a table that exists. The
 * local push has to know that refusal, or neither a terminal nor `--yes` gets past it.
 */

const lines: string[] = []
vi.mock("../src/ui/messages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/messages.js")>()),
  plain: (line?: string) => lines.push(line ?? ""),
  warn: (line: string) => lines.push(`warn: ${line}`),
}))

const { DEV_DESTRUCTIVE_POLICY, DestructiveChangeRefused, consentDepsFromDiff, pushConsentingToDestructive } =
  await import("../src/destructive-consent.js")
const { classifyRefusalOutput, consentRefusal, explainRefusal } = await import("../src/push-refusal.js")

const ANON = "anon can now read notes: all rows"
const SIGNED_IN = "authenticated can now read all rows of notes, not only those a rule allows"
/** What engine 0.20.0 prints when a push without `--force` would widen access. */
const WIDEN_TEXT = `Error: 2 change(s) widen access to existing tables: ${ANON}; ${SIGNED_IN}. Use --force to proceed.`

const widened = [
  { key: "widen_access:notes.anon.read", message: ANON },
  { key: "widen_access:notes.authenticated.read", message: SIGNED_IN },
]
const fill = { key: "backfill:customers.phone", message: "customers.phone is required and has no default" }
const rewrite = { key: "rewrite:items.qty", message: "items.qty changes its type: locks items" }
const diffOf = (...consent: NonNullable<DiffResult["consent"]>): DiffResult => ({ operations: [], consent })

const policy = { yes: false, apply: "supatype push --yes" }
const refusingUnforced = () =>
  vi.fn(async (force: boolean) => {
    if (!force) throw new EngineError(`Engine /push failed (exit 1): ${WIDEN_TEXT}`, "/push", 1, "")
    return "forced"
  })
const deps = (diff: DiffResult) => consentDepsFromDiff("/p", async () => diff)

afterEach(() => {
  lines.length = 0
})

describe("the refusal", () => {
  it("is read as one a person can consent to, and explained without the engine's flag", () => {
    expect(consentRefusal(WIDEN_TEXT)).toEqual({ kind: "widen-access", count: 2 })
    const refusal = classifyRefusalOutput(WIDEN_TEXT)
    expect(refusal).toEqual({ kind: "widen-access", count: 2 })
    if (refusal === null) return
    const { headline, hints } = explainRefusal(refusal, { command: "supatype push" })
    expect(headline).toContain("let a role do more")
    expect(hints.join("\n")).toContain("supatype push --yes")
  })
})

describe("a local push that widens access", () => {
  it("--yes pushes again forced", async () => {
    const push = refusingUnforced()
    expect(await pushConsentingToDestructive(push, { ...policy, yes: true })).toBe("forced")
    expect(push.mock.calls).toEqual([[false], [true]])
  })

  it("asks in a terminal, naming who gains what", async () => {
    const push = refusingUnforced()
    const ask = vi.fn(async () => true)
    await pushConsentingToDestructive(push, policy, { ...deps(diffOf(...widened)), interactive: () => true, ask })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(lines.join("\n")).toContain(ANON)
    expect(lines.join("\n")).toContain(SIGNED_IN)
    expect(lines.join("\n")).not.toContain("drop data")
  })

  it("off a terminal refuses, naming --yes and not the engine's flag", async () => {
    const push = refusingUnforced()
    const refused = pushConsentingToDestructive(push, policy, { ...deps(diffOf(...widened)), interactive: () => false })
    await expect(refused).rejects.toBeInstanceOf(DestructiveChangeRefused)
    await expect(refused).rejects.toThrow(/anon can now read notes.*supatype push --yes/s)
    await expect(refused).rejects.not.toThrow(/--force/)
    expect(push.mock.calls).toEqual([[false]])
  })
})

describe("supatype dev", () => {
  it.each([
    ["widens access", [...widened]],
    ["widens access and fills rows", [...widened, fill]],
  ])("applies a push that %s without asking", async (_name, items) => {
    const push = refusingUnforced()
    const applied = await pushConsentingToDestructive(push, DEV_DESTRUCTIVE_POLICY, {
      ...deps(diffOf(...items)),
      interactive: () => false,
    })
    expect(applied).toBe("forced")
  })

  it("asks when the push would also rewrite a large table, since force would allow that too", async () => {
    const push = refusingUnforced()
    const refused = pushConsentingToDestructive(push, DEV_DESTRUCTIVE_POLICY, {
      ...deps(diffOf(...widened, rewrite)),
      interactive: () => false,
    })
    await expect(refused).rejects.toBeInstanceOf(DestructiveChangeRefused)
    expect(push.mock.calls).toEqual([[false]])
  })
})

describe("the MCP push tool", () => {
  it("refuses until the user agrees, saying who gains what", async () => {
    const apply = vi.fn<PushDeps["apply"]>(async () => ({ stepFailed: false }))
    const run = {
      diff: async () => ({
        diff: diffOf(...widened),
        target: { mode: "local", environment: "local" } as const,
        cwd: "/p",
        config: projectConfig(),
        ast: emptyAst(),
      }),
      apply,
    }
    const outcome = await pushProject("/p", {}, run)
    expect(outcome).toMatchObject({ status: "refused", reason: "needs-consent", flag: "confirmDestructive" })
    expect(outcome.status === "refused" && outcome.message).toContain(ANON)
    expect(apply).not.toHaveBeenCalled()
  })
})
