import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { hasEnvValue, MANAGED_MARKER, readComposeEnvInt, readEnvFile, readEnvInt, readEnvValue, upsertEnvFile } from "../src/env-file.js"

/**
 * `.env` is a file operators edit by hand, and the CLI rewrites it on every compose run.
 *
 * Two defects motivated this: the rewrite rebuilt the file from its assignments alone, so every
 * comment and blank line vanished; and the image keys derivable from `versions` were deleted
 * unconditionally, so `SUPATYPE_REALTIME_IMAGE` could be overridden from `.env` and
 * `SUPATYPE_SERVER_IMAGE` could not. Same file, same shape, different rules, which is how an hour
 * goes into wondering why a locally built image is ignored.
 */
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "supatype-env-"))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

const write = (body: string) => writeFileSync(join(dir, ".env"), body, "utf8")
const read = () => readFileSync(join(dir, ".env"), "utf8")

describe("upsertEnvFile", () => {
  it("keeps comments, blank lines and order", () => {
    write(`# notes about this project
DATABASE_URL=postgres://me@host/db

# the image I built by hand
SUPATYPE_SERVER_IMAGE=my/server:local
JWT_SECRET=abc
`)
    upsertEnvFile(dir, { ANON_KEY: "new" })

    const after = read()
    expect(after).toContain("# notes about this project")
    expect(after).toContain("# the image I built by hand")
    expect(after).toContain("SUPATYPE_SERVER_IMAGE=my/server:local")
    // Order preserved, new keys appended.
    expect(after.indexOf("DATABASE_URL")).toBeLessThan(after.indexOf("JWT_SECRET"))
    expect(after.indexOf("JWT_SECRET")).toBeLessThan(after.indexOf("ANON_KEY"))
    expect(after).toMatch(/\n\n/)
  })

  it("updates a value in place rather than moving it to the end", () => {
    write("A=1\nB=2\nC=3\n")
    upsertEnvFile(dir, { B: "changed" })
    expect(read()).toBe("A=1\nB=changed\nC=3\n")
  })

  it("leaves a hand-written value alone when asked to clean up managed keys", () => {
    // The reported bug, exactly: an operator's image override survived for realtime and was deleted
    // for the server.
    write("SUPATYPE_SERVER_IMAGE=my/server:local\n")
    upsertEnvFile(dir, {}, { removeManaged: ["SUPATYPE_SERVER_IMAGE"] })
    expect(readEnvFile(dir)["SUPATYPE_SERVER_IMAGE"]).toBe("my/server:local")
  })

  it("does clean up a value it wrote itself", () => {
    // Otherwise removing a pin from config leaves a stale image reference that silently keeps
    // running the old version, the reason the deletion existed at all.
    upsertEnvFile(
      dir,
      { SUPATYPE_SERVER_IMAGE: "supatype/server:v1.2.3" },
      { managed: ["SUPATYPE_SERVER_IMAGE"] },
    )
    expect(read()).toContain(MANAGED_MARKER)

    upsertEnvFile(dir, {}, { removeManaged: ["SUPATYPE_SERVER_IMAGE"] })
    expect(readEnvFile(dir)["SUPATYPE_SERVER_IMAGE"]).toBeUndefined()
    // And no orphaned marker comment left behind.
    expect(read()).not.toContain(MANAGED_MARKER)
  })

  it("takes over a hand-written value when config starts pinning it, and marks it", () => {
    write("SUPATYPE_SERVER_IMAGE=my/server:local\n")
    upsertEnvFile(
      dir,
      { SUPATYPE_SERVER_IMAGE: "supatype/server:v2.0.0" },
      { managed: ["SUPATYPE_SERVER_IMAGE"] },
    )
    const after = read()
    expect(after).toContain("SUPATYPE_SERVER_IMAGE=supatype/server:v2.0.0")
    expect(after).toContain(MANAGED_MARKER)
    // So the next run can clean it up again.
    upsertEnvFile(dir, {}, { removeManaged: ["SUPATYPE_SERVER_IMAGE"] })
    expect(readEnvFile(dir)["SUPATYPE_SERVER_IMAGE"]).toBeUndefined()
  })

  it("removes outright when asked, whoever wrote it", () => {
    // For a seed secret being retired.
    write("SUPATYPE_ADMIN_PASSWORD=temporary\nJWT_SECRET=keep\n")
    upsertEnvFile(dir, {}, { remove: ["SUPATYPE_ADMIN_PASSWORD"] })
    expect(readEnvFile(dir)["SUPATYPE_ADMIN_PASSWORD"]).toBeUndefined()
    expect(readEnvFile(dir)["JWT_SECRET"]).toBe("keep")
  })

  it("puts a note where a key's first line was, whether the line stays or goes with its marker", () => {
    write(`A=1\n${MANAGED_MARKER}\nGONE=1\nGONE=2\nB=2\n`)
    upsertEnvFile(dir, {}, { remove: ["GONE"], noteAt: { key: "GONE", text: "# GONE: see the config" } })
    expect(read()).toBe("A=1\n# GONE: see the config\nB=2\n")

    write(`A=1\n${MANAGED_MARKER}\nKEPT=1\n`)
    upsertEnvFile(dir, {}, { noteAt: { key: "KEPT", text: "# KEPT: see the config" } })
    expect(read()).toBe(`A=1\n# KEPT: see the config\n${MANAGED_MARKER}\nKEPT=1\n`)
  })

  it("still accepts the old array argument as an unconditional removal", () => {
    write("GONE=1\nSTAYS=2\n")
    upsertEnvFile(dir, {}, ["GONE"])
    expect(readEnvFile(dir)).toEqual({ STAYS: "2" })
  })

  it("creates the file when absent", () => {
    upsertEnvFile(dir, { A: "1" })
    expect(read()).toBe("A=1\n")
  })

  it("does not treat a commented-out assignment as a value", () => {
    // `# FOO=bar` is a note, not a setting, the old parser kept it as a key called "# FOO".
    write("# FOO=bar\nREAL=1\n")
    upsertEnvFile(dir, { REAL: "2" })
    expect(read()).toContain("# FOO=bar")
    expect(readEnvFile(dir)).toEqual({ REAL: "2" })
  })
})

describe("upsertEnvFile refuses values a dotenv reader would reinterpret", () => {
  const BEFORE = "# kept as it is\nJWT_SECRET=abc\n"
  const INJECTED = "SUPATYPE_JWT_SECRET=attacker-controlled"
  const QUOTED = [
    ["a single quote", `'x'${INJECTED}`],
    ["a double quote", `"x"${INJECTED}`],
    ["spaces before a single quote", `  'x'${INJECTED}`],
    ["a tab before a double quote", `\t"x"${INJECTED}`],
    ["a non-breaking space before a single quote", `\u00a0'x'${INJECTED}`],
    ["an em space before a double quote", `\u2003"x"${INJECTED}`],
  ] as const

  for (const [what, value] of QUOTED) {
    it(`refuses a value with ${what} and leaves the file unchanged`, () => {
      write(BEFORE)
      expect(() => upsertEnvFile(dir, { SUPATYPE_SMTP_PASS: value })).toThrow(/SUPATYPE_SMTP_PASS/)
      expect(read()).toBe(BEFORE)
    })
  }

  it("refuses a newline injection before writing anything", () => {
    write(BEFORE)
    expect(() => upsertEnvFile(dir, { ANON_KEY: "fine", SUPATYPE_SMTP_PASS: `x\n${INJECTED}` })).toThrow(
      /SUPATYPE_SMTP_PASS/,
    )
    expect(read()).toBe(BEFORE)
  })

  it("refuses comment markers after whitespace and leading or trailing whitespace", () => {
    for (const value of ["x #note", "x\u00a0#note", " x", "x "]) {
      write(BEFORE)
      expect(() => upsertEnvFile(dir, { SUPATYPE_SMTP_PASS: value })).toThrow(/SUPATYPE_SMTP_PASS/)
      expect(read()).toBe(BEFORE)
    }
  })

  it("keeps ordinary values intact when the CLI reads them back", () => {
    const values = {
      DATABASE_URL: "postgres://u:p@h:5432/db?sslmode=require",
      JSON_CONFIG: '{"a":"b","n":1}',
      HASH: "abc#123",
      TRAILING_BACKSLASH: "C:\\Users\\me\\",
      QUOTES_INSIDE: `it's a "value"`,
    }
    upsertEnvFile(dir, values)
    expect(readEnvFile(dir)).toEqual(values)
  })
})

describe("a .env saved with a byte order mark", () => {
  // Windows tools write one: PowerShell 5's `Set-Content -Encoding utf8`, Notepad's "UTF-8 with
  // BOM". The single-key readers matched `^KEY=` against the raw text, so the first key in such a
  // file was invisible to them while readEnvFile, which trims each line, still saw it. A native
  // project with SUPATYPE_DEV_DB_PORT first silently started Postgres on another port.
  beforeEach(() => {
    writeFileSync(join(dir, ".env"), "\uFEFFSUPATYPE_DEV_DB_PORT=55660\r\nOTHER=1\r\n")
  })

  it("still yields its first key to every reader", () => {
    expect(readEnvFile(dir)["SUPATYPE_DEV_DB_PORT"]).toBe("55660")
    expect(readEnvValue(dir, "SUPATYPE_DEV_DB_PORT", "")).toBe("55660")
    expect(hasEnvValue(dir, "SUPATYPE_DEV_DB_PORT")).toBe(true)
    expect(readEnvInt(dir, "SUPATYPE_DEV_DB_PORT")).toBe(55660)
  })
})

describe(".env values read the way Docker Compose reads them", () => {
  // Compose (compose-go's dotenv parser) cuts an unquoted value at the first space followed by `#`
  // and trims what is left; a quoted value keeps its `#` and may carry a comment after the closing
  // quote. The CLI kept ` # note` as part of the value, so `JWT_SECRET=x  # note` signed keys with a
  // secret the stack, reading the same line through compose, did not have.
  const cases: ReadonlyArray<[string, string]> = [
    ["A=x  # note", "x"],
    ["A=x # note", "x"],
    ["A=x#not-a-comment", "x#not-a-comment"],
    ['A="x # kept"  # trailing', "x # kept"],
    ["A='y # kept'", "y # kept"],
    ["A=a b c", "a b c"],
    ["export A=exported", "exported"],
    ["A=  # only a comment", "# only a comment"],
  ]

  for (const [line, expected] of cases) {
    it(`reads ${JSON.stringify(line)} as ${JSON.stringify(expected)}`, () => {
      write(`${line}\n`)
      expect(readEnvFile(dir)["A"]).toBe(expected)
      expect(readEnvValue(dir, "A", "fallback")).toBe(expected)
    })
  }

  it("lets the last assignment of a key win, as compose does", () => {
    // F14: SUPATYPE_DEV_DB_PORT appended a second time was bound by compose and ignored by the CLI,
    // which read the first.
    write("SUPATYPE_DEV_DB_PORT=54329\nOTHER=1\nSUPATYPE_DEV_DB_PORT=55555\n")
    expect(readEnvFile(dir)["SUPATYPE_DEV_DB_PORT"]).toBe("55555")
    expect(readEnvValue(dir, "SUPATYPE_DEV_DB_PORT", "")).toBe("55555")
    expect(readEnvInt(dir, "SUPATYPE_DEV_DB_PORT")).toBe(55555)
  })

  it("does not count a blank value as present", () => {
    write("A=\nB=   \n")
    expect(hasEnvValue(dir, "A")).toBe(false)
    expect(hasEnvValue(dir, "B")).toBe(false)
    expect(readEnvValue(dir, "B", "fallback")).toBe("fallback")
  })
})

describe("upsertEnvFile with a key assigned more than once", () => {
  it("updates the existing assignment and leaves one line for the key", () => {
    write("A=1\nB=2\nA=3\n")
    upsertEnvFile(dir, { A: "9" })
    expect(read()).toBe("A=9\nB=2\n")
    expect(readEnvFile(dir)["A"]).toBe("9")
  })

  it("updates an `export` assignment rather than appending a second one", () => {
    write("export A=1\n")
    upsertEnvFile(dir, { A: "2" })
    expect(read()).toBe("A=2\n")
  })
})

/**
 * Every port the shell can override (Kong, the database, Deno) is read through this one rule, so a
 * value that is not a port is passed over the same way for each of them.
 */
describe("readComposeEnvInt", () => {
  it("takes the shell's port over .env's, and .env's when the shell's is blank or not a port", () => {
    write("SUPATYPE_KONG_PORT=18474\n")
    expect(readComposeEnvInt(dir, "SUPATYPE_KONG_PORT", {})).toBe(18474)
    expect(readComposeEnvInt(dir, "SUPATYPE_KONG_PORT", { SUPATYPE_KONG_PORT: " 18490 " })).toBe(18490)
    expect(readComposeEnvInt(dir, "SUPATYPE_KONG_PORT", { SUPATYPE_KONG_PORT: " " })).toBe(18474)
    expect(readComposeEnvInt(dir, "SUPATYPE_KONG_PORT", { SUPATYPE_KONG_PORT: "not a port" })).toBe(18474)
    expect(readComposeEnvInt(dir, "SUPATYPE_DENO_PORT", {})).toBeNull()
  })
})
