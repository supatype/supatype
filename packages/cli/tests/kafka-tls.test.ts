import { X509Certificate, createPrivateKey, createPublicKey } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { ensureKafkaTls, kafkaConnectLines, kafkaPort, kafkaTlsPaths } from "../src/kafka-tls.js"

/**
 * The local CA behind the Kafka port: a CA of the project's own and a server certificate it signs
 * for the names clients connect to, made once and reissued only when it stops being usable.
 */

const DAY = 24 * 60 * 60 * 1000
const now = new Date("2026-12-21T12:00:00Z")
let dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

function projectDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-kafka-tls-"))
  dirs.push(dir)
  return dir
}

function read(path: string): string {
  return readFileSync(path, "utf8")
}

describe("ensureKafkaTls", () => {
  it("makes a CA and a server certificate it signs for localhost and 127.0.0.1", () => {
    const cwd = projectDir()
    expect(ensureKafkaTls(cwd, "acme", now)).toEqual({ newCa: true, newServerCert: true })
    const paths = kafkaTlsPaths(cwd)
    const ca = new X509Certificate(read(paths.caCert))
    const server = new X509Certificate(read(paths.serverCert))

    expect(ca.ca).toBe(true)
    expect(ca.subject).toBe("CN=Supatype local Kafka CA (acme)")
    expect(ca.verify(ca.publicKey)).toBe(true)
    expect(server.ca).toBe(false)
    expect(server.checkIssued(ca)).toBe(true)
    expect(server.verify(ca.publicKey)).toBe(true)
    expect(server.subjectAltName).toBe("DNS:localhost, IP Address:127.0.0.1")
    expect(server.checkHost("localhost")).toBe("localhost")
    expect(server.checkIP("127.0.0.1")).toBe("127.0.0.1")
    expect(server.checkHost("example.com")).toBeUndefined()
    expect(server.keyUsage).toEqual(["1.3.6.1.5.5.7.3.1"])
    expect(new Date(server.validFrom).getTime()).toBeLessThan(now.getTime())
    expect(new Date(server.validTo).getTime() - now.getTime()).toBeGreaterThan(800 * DAY)
    expect(createPublicKey(createPrivateKey(read(paths.serverKey))).equals(server.publicKey)).toBe(true)
    expect(createPublicKey(createPrivateKey(read(paths.caKey))).equals(ca.publicKey)).toBe(true)
  })

  it.skipIf(process.platform === "win32")("keeps both private keys readable by this user alone", () => {
    const cwd = projectDir()
    ensureKafkaTls(cwd, "acme", now)
    const paths = kafkaTlsPaths(cwd)
    expect(statSync(paths.caKey).mode & 0o777).toBe(0o600)
    expect(statSync(paths.serverKey).mode & 0o777).toBe(0o600)
  })

  it("changes nothing on the next run", () => {
    const cwd = projectDir()
    ensureKafkaTls(cwd, "acme", now)
    const paths = kafkaTlsPaths(cwd)
    const before = [paths.caCert, paths.caKey, paths.serverCert, paths.serverKey].map(read)
    expect(ensureKafkaTls(cwd, "acme", new Date(now.getTime() + DAY))).toEqual({ newCa: false, newServerCert: false })
    expect([paths.caCert, paths.caKey, paths.serverCert, paths.serverKey].map(read)).toEqual(before)
  })

  it("reissues a server certificate near its expiry under the same CA", () => {
    const cwd = projectDir()
    ensureKafkaTls(cwd, "acme", now)
    const paths = kafkaTlsPaths(cwd)
    const ca = read(paths.caCert)
    const server = read(paths.serverCert)
    expect(ensureKafkaTls(cwd, "acme", new Date(now.getTime() + 800 * DAY))).toEqual({ newCa: false, newServerCert: true })
    expect(read(paths.caCert)).toBe(ca)
    expect(read(paths.serverCert)).not.toBe(server)
    expect(new X509Certificate(read(paths.serverCert)).checkIssued(new X509Certificate(ca))).toBe(true)
  })

  it("reissues a server certificate whose key is not its own", () => {
    const cwd = projectDir()
    ensureKafkaTls(cwd, "acme", now)
    const paths = kafkaTlsPaths(cwd)
    writeFileSync(paths.serverKey, read(paths.caKey))
    expect(ensureKafkaTls(cwd, "acme", now)).toEqual({ newCa: false, newServerCert: true })
    const server = new X509Certificate(read(paths.serverCert))
    expect(createPublicKey(createPrivateKey(read(paths.serverKey))).equals(server.publicKey)).toBe(true)
  })

  it("makes a new CA, and a server certificate under it, when the CA key is gone", () => {
    const cwd = projectDir()
    ensureKafkaTls(cwd, "acme", now)
    const paths = kafkaTlsPaths(cwd)
    const oldCa = read(paths.caCert)
    rmSync(paths.caKey)
    expect(ensureKafkaTls(cwd, "acme", now)).toEqual({ newCa: true, newServerCert: true })
    const ca = new X509Certificate(read(paths.caCert))
    expect(read(paths.caCert)).not.toBe(oldCa)
    expect(new X509Certificate(read(paths.serverCert)).checkIssued(ca)).toBe(true)
  })

  it("replaces a server certificate a different CA signed", () => {
    const cwd = projectDir()
    const other = projectDir()
    ensureKafkaTls(cwd, "acme", now)
    ensureKafkaTls(other, "acme", now)
    const paths = kafkaTlsPaths(cwd)
    writeFileSync(paths.serverCert, read(kafkaTlsPaths(other).serverCert))
    writeFileSync(paths.serverKey, read(kafkaTlsPaths(other).serverKey))
    expect(ensureKafkaTls(cwd, "acme", now)).toEqual({ newCa: false, newServerCert: true })
    expect(new X509Certificate(read(paths.serverCert)).checkIssued(new X509Certificate(read(paths.caCert)))).toBe(true)
  })
})

describe("kafkaPort", () => {
  it("is 9092 unless SUPATYPE_KAFKA_PORT names a port", () => {
    const cwd = projectDir()
    expect(kafkaPort(cwd, {})).toBe(9092)
    expect(kafkaPort(cwd, { SUPATYPE_KAFKA_PORT: "19092" })).toBe(19092)
    expect(kafkaPort(cwd, { SUPATYPE_KAFKA_PORT: "nope" })).toBe(9092)
    writeFileSync(join(cwd, ".env"), "SUPATYPE_KAFKA_PORT=29092\n")
    expect(kafkaPort(cwd, {})).toBe(29092)
    expect(kafkaPort(cwd, { SUPATYPE_KAFKA_PORT: "19092" })).toBe(19092)
  })
})

describe("kafkaConnectLines", () => {
  it("names the bootstrap address, the protocol, the CA file and the login", () => {
    const cwd = projectDir()
    const text = kafkaConnectLines(cwd, 9092).join("\n")
    expect(text).toContain("bootstrap localhost:9092")
    expect(text).toContain("SASL_SSL")
    expect(text).toContain("PLAIN")
    expect(text).toContain(kafkaTlsPaths(cwd).caCert)
    expect(text).toContain("a Postgres role and its password")
  })
})
