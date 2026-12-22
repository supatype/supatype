import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { composeHostPath } from "../src/compose-host-path.js"
import { imageServesKafka, kafkaStackLines, kafkaTlsPaths } from "../src/kafka-tls.js"
import { setPostgresTagCheck } from "../src/postgres-image.js"
import type { SupatypeProjectConfig } from "../src/project-config.js"
import { renderSelfHostCompose, selfHostComposePaths, writeSelfHostCompose } from "../src/self-host-compose.js"

/**
 * A schema that declares a Topic opens pg_topics' Kafka port: TLS from the CLI's local CA, SASL PLAIN
 * as a Postgres role, published on 127.0.0.1 only in dev and self-host alike.
 */

const PORT = "${SUPATYPE_KAFKA_PORT:-9092}"
const PUBLISHED = `- "127.0.0.1:${PORT}:${PORT}"`

function project(extra: Partial<SupatypeProjectConfig> = {}): SupatypeProjectConfig {
  return {
    project: { name: "acme" },
    database: { provider: "docker" },
    server: { mode: "dev" },
    app: { mode: "none" },
    ...extra,
  }
}

/** The lines of one compose service, up to the next service. */
function serviceBlock(compose: string, name: string): string {
  const start = compose.indexOf(`\n  ${name}:\n`)
  if (start < 0) throw new Error(`no ${name} service`)
  const rest = compose.slice(start + 1)
  const next = rest.slice(1).search(/\n {2}[a-z][a-z0-9-]*:\n/)
  return next < 0 ? rest : rest.slice(0, next + 1)
}

let dirs: string[] = []
beforeEach(() => {
  dirs = []
  setPostgresTagCheck(() => "local")
})
afterEach(() => {
  setPostgresTagCheck(undefined)
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function projectDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "supatype-kafka-compose-"))
  dirs.push(dir)
  writeFileSync(join(dir, ".env"), `JWT_SECRET=${"j".repeat(64)}\n`, "utf8")
  return dir
}

/** A Postgres image that opens the Kafka listener, named the way a local build or CI names it. */
const LISTENING_IMAGE = { database: { provider: "docker", image: "supatype/postgres:17-latest" } } as const

describe.each([
  ["dev", true],
  ["self-host", false],
])("%s compose with a topic", (_label, devLocal) => {
  const cwd = process.cwd()
  const db = (): string =>
    serviceBlock(renderSelfHostCompose(project(LISTENING_IMAGE), cwd, { devLocal, topics: true }), "db")

  it("publishes the Kafka port on 127.0.0.1 only, the same number on both sides", () => {
    expect(db()).toContain(PUBLISHED)
    expect(db()).not.toContain("SUPATYPE_PUBLISH_ADDRESS:-127.0.0.1}:${SUPATYPE_KAFKA_PORT")
  })

  it("turns the listener on at that port, advertised as localhost, with the certificate pair", () => {
    const block = db()
    expect(block).toContain(`SUPATYPE_TOPICS_PORT: "${PORT}"`)
    expect(block).toContain("SUPATYPE_TOPICS_ADVERTISED_HOST: localhost")
    expect(block).toContain("SUPATYPE_TOPICS_TLS_CERT_FILE: /etc/supatype/kafka/server.crt")
    expect(block).toContain("SUPATYPE_TOPICS_TLS_KEY_FILE: /etc/supatype/kafka/server.key")
  })

  it("mounts the server certificate and key read-only, and never the CA key", () => {
    const block = db()
    const paths = kafkaTlsPaths(cwd)
    expect(block).toContain(`source: ${JSON.stringify(composeHostPath(paths.serverCert))}\n        target: /etc/supatype/kafka/server.crt\n        read_only: true`)
    expect(block).toContain(`source: ${JSON.stringify(composeHostPath(paths.serverKey))}\n        target: /etc/supatype/kafka/server.key\n        read_only: true`)
    expect(block).not.toContain("ca.key")
  })
})

describe("compose without a Kafka port", () => {
  const cwd = process.cwd()

  it("opens nothing when the schema declares no topic", () => {
    const db = serviceBlock(renderSelfHostCompose(project(LISTENING_IMAGE), cwd, { devLocal: true, topics: false }), "db")
    expect(db).not.toContain("SUPATYPE_TOPICS_PORT")
    expect(db).not.toContain("SUPATYPE_KAFKA_PORT")
    expect(db).not.toContain("/etc/supatype/kafka")
  })

  it("opens nothing on an image too old to listen", () => {
    const old = project({ database: { provider: "docker", image: "supatype/postgres:18-20.4.1" } })
    const db = serviceBlock(renderSelfHostCompose(old, cwd, { devLocal: true, topics: true }), "db")
    expect(db).not.toContain("SUPATYPE_TOPICS_PORT")
    expect(db).not.toContain("SUPATYPE_KAFKA_PORT")
  })
})

describe("imageServesKafka", () => {
  const cwd = process.cwd()
  const withImage = (image: string): SupatypeProjectConfig => project({ database: { provider: "docker", image } })

  it("is false only for an image known to be older than the listener", () => {
    expect(imageServesKafka(withImage("supatype/postgres:18-20.4.1"), cwd)).toBe(false)
    expect(imageServesKafka(withImage("supatype/postgres:17.2.13"), cwd)).toBe(false)
    expect(imageServesKafka(withImage("supatype/postgres:18-20.5.0"), cwd)).toBe(true)
    expect(imageServesKafka(withImage("supatype/postgres:17-21.0.0"), cwd)).toBe(true)
    expect(imageServesKafka(withImage("supatype/postgres:17-latest"), cwd)).toBe(true)
    expect(imageServesKafka(withImage("supatype/postgres:topics-dev"), cwd)).toBe(true)
  })

  it("says why there is no port rather than how to connect to one", () => {
    expect(kafkaStackLines(withImage("supatype/postgres:18-20.4.1"), cwd).join("\n")).toContain("has no Kafka listener")
    expect(kafkaStackLines(withImage("supatype/postgres:17-latest"), cwd).join("\n")).toContain("bootstrap localhost:9092")
    expect(kafkaStackLines(project({ database: { provider: "docker", external: { url: "postgres://u:p@db.example.com/x" } } }), cwd)).toEqual([])
  })
})

describe("writeSelfHostCompose with a topic", () => {
  it("makes the certificate the compose file mounts", () => {
    const cwd = projectDir()
    const paths = writeSelfHostCompose(cwd, project(LISTENING_IMAGE), { devLocal: true, topics: true })
    const tls = kafkaTlsPaths(cwd)
    for (const file of [tls.caCert, tls.caKey, tls.serverCert, tls.serverKey]) expect(existsSync(file)).toBe(true)
    expect(readFileSync(paths.composePath, "utf8")).toContain(PUBLISHED)
    expect(selfHostComposePaths(cwd).composePath).toBe(paths.composePath)
  })

  it("makes none without one", () => {
    const cwd = projectDir()
    writeSelfHostCompose(cwd, project(LISTENING_IMAGE), { devLocal: true, topics: false })
    expect(existsSync(kafkaTlsPaths(cwd).dir)).toBe(false)
  })
})
