import { describe, expect, it } from "vitest"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { ensureSuperuserPeerLogin, hbaWithSuperuserPeer, identWithSuperuserPeer } from "../src/native-peer-login.js"

// pg_topics' partition worker runs inside the postmaster and connects over the Unix socket as the
// bootstrap superuser with no password. Native dev asks every login for a password, so the worker
// was refused every 5 seconds and no new partitions were made. The image lets that login in by peer
// for the OS users that own the data directory; these pin the same rule on a native cluster.

const scramHba = [
  "# TYPE  DATABASE        USER            ADDRESS                 METHOD",
  "local   all             all                                     scram-sha-256",
  "host    all             all             127.0.0.1/32            scram-sha-256",
  "",
].join("\n")

function activeLines(text: string): string[] {
  return text.split("\n").filter((l) => l.trim() !== "" && !l.trimStart().startsWith("#"))
}

describe("the superuser's peer login on a native cluster", () => {
  it("comes before every other rule, for the superuser over the socket only", () => {
    const out = hbaWithSuperuserPeer(scramHba)
    expect(out).not.toBeNull()
    const active = activeLines(out ?? "")
    expect(active[0]).toMatch(/^local\s+all\s+postgres\s+peer\s+map=supatype_native$/)
    expect(active.slice(1)).toEqual(activeLines(scramHba))
  })

  it("maps only the OS user running dev to the superuser", () => {
    const out = identWithSuperuserPeer("# MAPNAME SYSTEM-USERNAME PG-USERNAME\n", "nic")
    expect(activeLines(out ?? "")).toEqual(['supatype_native "nic" postgres'])
    expect(identWithSuperuserPeer(out ?? "", "nic")).toBeNull()
  })

  it("is written into the data directory, and a second run changes nothing", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-peer-"))
    writeFileSync(join(dir, "pg_hba.conf"), scramHba)
    writeFileSync(join(dir, "pg_ident.conf"), "")
    expect(ensureSuperuserPeerLogin(dir, "nic", "linux")).toBe(true)
    const hba = readFileSync(join(dir, "pg_hba.conf"), "utf8")
    const ident = readFileSync(join(dir, "pg_ident.conf"), "utf8")
    expect(activeLines(hba)[0]).toContain("peer map=supatype_native")
    expect(activeLines(ident)).toEqual(['supatype_native "nic" postgres'])
    expect(ensureSuperuserPeerLogin(dir, "nic", "linux")).toBe(false)
  })

  it("is left out on Windows, where Postgres has no peer login", () => {
    const dir = mkdtempSync(join(tmpdir(), "supatype-peer-"))
    writeFileSync(join(dir, "pg_hba.conf"), scramHba)
    expect(ensureSuperuserPeerLogin(dir, "nic", "win32")).toBe(false)
    expect(readFileSync(join(dir, "pg_hba.conf"), "utf8")).toBe(scramHba)
  })
})
