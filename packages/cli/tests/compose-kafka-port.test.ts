import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { composeHostPath } from "../src/compose-host-path.js"
import { kafkaStackLines, kafkaTlsPaths } from "../src/kafka-tls.js"
import { imageServesKafka, setPostgresTagCheck } from "../src/postgres-image.js"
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

describe.each([
  ["dev", true],
  ["self-host", false],
])("%s server, for Studio's Connect page", (_label, devLocal) => {
  const cwd = process.cwd()
  const server = (topics: boolean): string =>
    serviceBlock(renderSelfHostCompose(project(LISTENING_IMAGE), cwd, { devLocal, topics }), "server")

  it("is told the Kafka address and the CA file as the host has them, when the port is open", () => {
    const block = server(true)
    expect(block).toContain(`      SUPATYPE_KAFKA_BOOTSTRAP: "localhost:${PORT}"\n`)
    expect(block).toContain(`      SUPATYPE_KAFKA_CA_FILE: ${JSON.stringify(kafkaTlsPaths(cwd).caCert)}\n`)
  })

  it("is told of no Kafka port without a topic", () => {
    expect(server(false)).not.toContain("SUPATYPE_KAFKA")
  })
})

describe("a dollar in a folder name", () => {
  const cwd = join(tmpdir(), "pay$day")
  const config = project({ ...LISTENING_IMAGE, functions: { path: "fn$x" }, app: { mode: "static", static_dir: "out$y" } })
  const compose = (): string[] => renderSelfHostCompose(config, cwd, { devLocal: false, topics: true }).split("\n")
  const naming = (part: string): string[] => compose().filter((line) => line.includes(part))

  it.each([
    ["the host paths it mounts and the CA file", "pay$", "pay$$day"],
    ["the functions folder inside the containers", "fn$", "fn$$x"],
    ["the static folder inside the containers", "out$", "out$$y"],
  ])("is not interpolated by compose in %s", (_what, part, written) => {
    const lines = naming(part)
    expect(lines.length).toBeGreaterThan(0)
    for (const line of lines) expect(line).toContain(written)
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
  it("is false only for an image known to be older than the listener", () => {
    expect(imageServesKafka("supatype/postgres:18-20.4.1")).toBe(false)
    expect(imageServesKafka("supatype/postgres:17.2.13")).toBe(false)
    expect(imageServesKafka("supatype/postgres:18-20.5.0")).toBe(true)
    expect(imageServesKafka("supatype/postgres:17-21.0.0")).toBe(true)
    expect(imageServesKafka("supatype/postgres:17-latest")).toBe(true)
    expect(imageServesKafka("supatype/postgres:topics-dev")).toBe(true)
  })
})

describe("kafkaStackLines", () => {
  const withImage = (image: string): SupatypeProjectConfig => project({ database: { provider: "docker", image } })

  /** A project whose schema declares a Topic, which is what turns the port on. */
  function topicProject(): string {
    const cwd = projectDir()
    mkdirSync(join(cwd, "schema"))
    writeFileSync(
      join(cwd, "schema", "index.ts"),
      [
        `import type { Model, UUID, Topic, Public } from "@supatype/types"`,
        `export type Order = Model<{ id: UUID }, { access: { read: Public } }>`,
        `export type T = Topic<"audit", { event: { actor: string } }>`,
        "",
      ].join("\n"),
      "utf8",
    )
    return cwd
  }

  it("says how to connect when the image listens", () => {
    expect(kafkaStackLines(withImage("supatype/postgres:17-latest"), topicProject()).join("\n")).toContain("bootstrap localhost:9092")
  })

  it("says why there is no port rather than how to connect to one", () => {
    expect(kafkaStackLines(withImage("supatype/postgres:18-20.4.1"), topicProject()).join("\n")).toContain("has no Kafka listener")
  })

  it("says nothing without a topic or for an external database", () => {
    expect(kafkaStackLines(withImage("supatype/postgres:17-latest"), projectDir())).toEqual([])
    const external = project({ database: { provider: "docker", external: { url: "postgres://u:p@db.example.com/x" } } })
    expect(kafkaStackLines(external, topicProject())).toEqual([])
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
