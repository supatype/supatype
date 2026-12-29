import { afterEach, describe, expect, it, vi } from "vitest"
import { EngineError, type DiffResult } from "../src/engine-client.js"
import { pushProject, type PushDeps } from "../src/push-project.js"
import { projectConfig } from "./support/project-config.js"
import { emptyAst } from "./support/schema-ast.js"

/**
 * A required field with no default gives each row a table already holds a placeholder. The engine
 * refuses that without `force`. The CLI did not know the refusal, so on a docker project neither a
 * terminal nor `--yes` got past it. `supatype dev` fills them without asking.
 */

const lines: string[] = []
vi.mock("../src/ui/messages.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/ui/messages.js")>()),
  plain: (line?: string) => lines.push(line ?? ""),
  warn: (line: string) => lines.push(`warn: ${line}`),
}))

const { DEV_DESTRUCTIVE_POLICY, DestructiveChangeRefused, consentDepsFromDiff, pushConsentingToDestructive } =
  await import("../src/destructive-consent.js")
const { classifyRefusalOutput, consentRefusal } = await import("../src/push-refusal.js")

const FILL = "customers.phone is required and has no default: 3 existing rows get ''"
const REWRITE = "items.qty changes its type from int4 to BIGINT: locks items while it rewrites ~120000 rows"
/** What engine 0.20.0 prints when a push without `--force` would fill rows. */
const FILL_TEXT =
  `Error: 1 added column(s) fill existing rows with a placeholder value: ${FILL}. Make the field optional or give ` +
  "it a default to choose what those rows hold. Use --force to proceed."

const fillItem = { key: "backfill:customers.phone", message: FILL }
const rewriteItem = { key: "rewrite:items.qty", message: REWRITE }
const diffOf = (...consent: NonNullable<DiffResult["consent"]>): DiffResult => ({
  operations: [{ type: "add_column", table: "customers", column: "phone", risk: "safe" }],
  consent,
})

const policy = { yes: false, apply: "supatype push --yes" }
const refusingUnforced = () =>
  vi.fn(async (force: boolean) => {
    if (!force) throw new EngineError(`Engine /push failed (exit 1): ${FILL_TEXT}`, "/push", 1, "")
    return "forced"
  })
const deps = (diff: DiffResult) => consentDepsFromDiff("/p", async () => diff)

afterEach(() => {
  lines.length = 0
})

describe("the refusal", () => {
  it("is read as one a person can consent to", () => {
    expect(consentRefusal(FILL_TEXT)).toEqual({ kind: "backfill", count: 1 })
    expect(classifyRefusalOutput(FILL_TEXT)).toEqual({ kind: "backfill", count: 1 })
  })
})

describe("a docker push that fills rows", () => {
  it("--yes pushes again forced", async () => {
    const push = refusingUnforced()
    expect(await pushConsentingToDestructive(push, { ...policy, yes: true })).toBe("forced")
    expect(push.mock.calls).toEqual([[false], [true]])
  })

  it("asks in a terminal, showing the rows and anything else a yes would allow", async () => {
    const push = refusingUnforced()
    const ask = vi.fn(async () => true)
    await pushConsentingToDestructive(push, policy, { ...deps(diffOf(fillItem, rewriteItem)), interactive: () => true, ask })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(lines.join("\n")).toContain(FILL)
    expect(lines.join("\n")).toContain(REWRITE)
    expect(lines.join("\n")).not.toContain("drop data")
  })

  it("off a terminal refuses with the ways out, and not the engine's flag", async () => {
    const push = refusingUnforced()
    const refused = pushConsentingToDestructive(push, policy, { ...deps(diffOf(fillItem)), interactive: () => false })
    await expect(refused).rejects.toBeInstanceOf(DestructiveChangeRefused)
    await expect(refused).rejects.toThrow(/default.*supatype push --yes/s)
    await expect(refused).rejects.not.toThrow(/--force/)
    expect(push.mock.calls).toEqual([[false]])
  })
})

describe("a dropping push that also fills rows", () => {
  it("lists both before it asks", async () => {
    const push = vi.fn(async (force: boolean) => {
      if (!force) throw new EngineError("1 destructive operation(s) detected. Use --force to proceed.", "/push", 1, "")
      return "forced"
    })
    const diff = diffOf(fillItem)
    diff.operations.push({ type: "drop_column", table: "customers", column: "fax", risk: "destructive" })
    await pushConsentingToDestructive(push, policy, { ...deps(diff), interactive: () => true, ask: async () => true })
    expect(lines.join("\n")).toContain("fax")
    expect(lines.join("\n")).toContain(FILL)
  })
})

describe("supatype dev", () => {
  it("fills them without asking, in a terminal or not", async () => {
    for (const interactive of [true, false]) {
      const push = refusingUnforced()
      const ask = vi.fn(async () => false)
      const applied = await pushConsentingToDestructive(push, DEV_DESTRUCTIVE_POLICY, {
        ...deps(diffOf(fillItem)),
        interactive: () => interactive,
        ask,
      })
      expect(applied).toBe("forced")
      expect(ask).not.toHaveBeenCalled()
    }
  })

  it.each([
    ["the push would also rewrite a large table", async () => diffOf(fillItem, rewriteItem)],
    ["the diff cannot be read", async () => Promise.reject(new Error("no database"))],
    ["the engine lists nothing", async () => ({ operations: [] })],
  ])("asks when %s, since force would allow that too", async (_name, diff: () => Promise<DiffResult>) => {
    const push = refusingUnforced()
    const refused = pushConsentingToDestructive(push, DEV_DESTRUCTIVE_POLICY, {
      ...consentDepsFromDiff("/p", diff),
      interactive: () => false,
    })
    await expect(refused).rejects.toBeInstanceOf(DestructiveChangeRefused)
    expect(push.mock.calls).toEqual([[false]])
  })
})

describe("the MCP push tool", () => {
  const project = (diff: DiffResult) => ({
    diff,
    target: { mode: "local", environment: "local" } as const,
    cwd: "/p",
    config: projectConfig(),
    ast: emptyAst(),
  })

  it.each([
    ["fills rows", fillItem],
    ["rewrites a large table", rewriteItem],
  ])("refuses a push that %s until the user agrees, saying what it does", async (_name, item) => {
    const apply = vi.fn<PushDeps["apply"]>(async () => ({ stepFailed: false }))
    const run = { diff: async () => project(diffOf(item)), apply }
    const outcome = await pushProject("/p", {}, run)
    expect(outcome).toMatchObject({ status: "refused", reason: "needs-consent", flag: "confirmDestructive", destructive: false })
    expect(outcome.status === "refused" && outcome.message).toContain(item.message)
    expect(apply).not.toHaveBeenCalled()

    await pushProject("/p", { confirmDestructive: true }, run)
    expect(apply).toHaveBeenCalledTimes(1)
  })
})
