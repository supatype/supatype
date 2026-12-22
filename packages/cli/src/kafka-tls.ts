/**
 * The Kafka port a local stack opens when the schema declares a `Topic<>`.
 *
 * pg_topics' listener speaks TLS only and logs clients in with SASL PLAIN as a Postgres role and
 * its password, so the stack needs a certificate. The CLI keeps a CA of its own per project in
 * `.supatype/kafka/` (gitignored, beside the project's other local secrets) and signs the
 * listener's certificate with it. A client trusts `ca.crt`; the server certificate can then be
 * reissued (it expires, or the names it covers change) without any client noticing.
 *
 * The port is published on 127.0.0.1 only, in dev and in self-host alike: it is reachable from
 * this machine and nowhere else. `SUPATYPE_PUBLISH_ADDRESS`, which can expose the database, does
 * not apply to it.
 */
import { createPrivateKey, createPublicKey, generateKeyPairSync, X509Certificate, type KeyObject } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { isIPv4 } from "node:net"
import { join, resolve } from "node:path"
import { readComposeEnvInt } from "./env-file.js"
import { imageServesKafka, KAFKA_LISTENER_SINCE, postgresImageFor } from "./postgres-image.js"
import { projectHasTopics } from "./project-topics.js"
import { usesExternalDatabase, type SupatypeProjectConfig } from "./project-config.js"
import { writeOwnerOnlyFile } from "./service-role-key-file.js"
import { RELEASE_IMAGES } from "./release-images.js"
import { issueCertificate } from "./x509-der.js"

/** The port clients connect to, and the listener's port inside the container: they must be equal. */
export const KAFKA_PORT_ENV = "SUPATYPE_KAFKA_PORT"
export const DEFAULT_KAFKA_PORT = 9092
/** The host name the listener advertises, which clients reconnect to and the certificate names. */
export const KAFKA_ADVERTISED_HOST = "localhost"
/** The names the server certificate covers. */
const KAFKA_SERVER_HOSTS: readonly string[] = [KAFKA_ADVERTISED_HOST, "127.0.0.1"]
/** Where the db container reads the listener's certificate pair. */
export const KAFKA_TLS_CONTAINER_DIR = "/etc/supatype/kafka"

const DAY_MS = 24 * 60 * 60 * 1000
const CA_LIFETIME_DAYS = 3650
/** Apple's limit for a TLS server certificate, which is the strictest client a developer may use. */
const SERVER_LIFETIME_DAYS = 825
/** Reissued when this close to expiry, so a stack started today still has a valid one next month. */
const RENEW_WITHIN_DAYS = 30
/** Backdated, so a client whose clock is a little behind does not see a certificate from the future. */
const BACKDATE_MS = 60 * 60 * 1000

export interface KafkaTlsPaths {
  dir: string
  caCert: string
  caKey: string
  serverCert: string
  serverKey: string
}

export function kafkaTlsPaths(cwd: string): KafkaTlsPaths {
  const dir = resolve(cwd, ".supatype", "kafka")
  return {
    dir,
    caCert: join(dir, "ca.crt"),
    caKey: join(dir, "ca.key"),
    serverCert: join(dir, "server.crt"),
    serverKey: join(dir, "server.key"),
  }
}

/** What {@link ensureKafkaTls} changed. */
export interface KafkaTlsResult {
  /** A new CA: clients that trusted the old one must be given the new `ca.crt`. */
  newCa: boolean
  /** A new server certificate, signed by the current CA. */
  newServerCert: boolean
}

interface KeyPair {
  privateKey: KeyObject
  publicKey: KeyObject
}

interface LoadedCa extends KeyPair {
  cert: X509Certificate
}

/**
 * Make the project's Kafka CA and server certificate where they are missing, unreadable, expiring,
 * or no longer match each other or the names clients use. Anything still good is left alone, so
 * running this on every `dev` changes nothing once the files exist.
 */
export function ensureKafkaTls(cwd: string, projectName: string, now: Date = new Date()): KafkaTlsResult {
  const paths = kafkaTlsPaths(cwd)
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 })
  let ca = loadCa(paths, now)
  const newCa = ca === undefined
  if (ca === undefined) ca = writeCa(paths, projectName, now)
  const newServerCert = newCa || !serverCertStillGood(paths, ca, now)
  if (newServerCert) writeServerCert(paths, ca, now)
  return { newCa, newServerCert }
}

function loadCa(paths: KafkaTlsPaths, now: Date): LoadedCa | undefined {
  try {
    const cert = new X509Certificate(readFileSync(paths.caCert))
    const privateKey = createPrivateKey(readFileSync(paths.caKey))
    const publicKey = createPublicKey(privateKey)
    const usable =
      cert.ca && cert.publicKey.equals(publicKey) && cert.verify(publicKey) && expiresAfter(cert, now, RENEW_WITHIN_DAYS)
    return usable ? { cert, privateKey, publicKey } : undefined
  } catch {
    return undefined
  }
}

function serverCertStillGood(paths: KafkaTlsPaths, ca: LoadedCa, now: Date): boolean {
  try {
    const cert = new X509Certificate(readFileSync(paths.serverCert))
    const key = createPrivateKey(readFileSync(paths.serverKey))
    return (
      cert.publicKey.equals(createPublicKey(key)) &&
      cert.checkIssued(ca.cert) &&
      cert.verify(ca.publicKey) &&
      expiresAfter(cert, now, RENEW_WITHIN_DAYS) &&
      KAFKA_SERVER_HOSTS.every((host) => coversHost(cert, host))
    )
  } catch {
    return false
  }
}

function coversHost(cert: X509Certificate, host: string): boolean {
  return isIPv4(host) ? cert.checkIP(host) !== undefined : cert.checkHost(host) !== undefined
}

function expiresAfter(cert: X509Certificate, now: Date, days: number): boolean {
  return new Date(cert.validTo).getTime() - now.getTime() > days * DAY_MS
}

function newKeyPair(): KeyPair {
  return generateKeyPairSync("ec", { namedCurve: "P-256" })
}

function writeCa(paths: KafkaTlsPaths, projectName: string, now: Date): LoadedCa {
  const keys = newKeyPair()
  const commonName = `Supatype local Kafka CA (${projectName})`
  const pem = issueCertificate({
    commonName,
    publicKey: keys.publicKey,
    issuerName: commonName,
    issuerPublicKey: keys.publicKey,
    issuerPrivateKey: keys.privateKey,
    notBefore: new Date(now.getTime() - BACKDATE_MS),
    notAfter: new Date(now.getTime() + CA_LIFETIME_DAYS * DAY_MS),
    role: { kind: "ca" },
  })
  writeSecret(paths.caKey, keys.privateKey)
  writeFileSync(paths.caCert, pem, "utf8")
  return { ...keys, cert: new X509Certificate(pem) }
}

function writeServerCert(paths: KafkaTlsPaths, ca: LoadedCa, now: Date): void {
  const keys = newKeyPair()
  const pem = issueCertificate({
    commonName: KAFKA_ADVERTISED_HOST,
    publicKey: keys.publicKey,
    issuerName: ca.cert.subject.replace(/^CN=/, ""),
    issuerPublicKey: ca.publicKey,
    issuerPrivateKey: ca.privateKey,
    notBefore: new Date(now.getTime() - BACKDATE_MS),
    notAfter: new Date(now.getTime() + SERVER_LIFETIME_DAYS * DAY_MS),
    role: { kind: "server", hosts: KAFKA_SERVER_HOSTS },
  })
  writeSecret(paths.serverKey, keys.privateKey)
  writeFileSync(paths.serverCert, pem, "utf8")
}

/** A private key as PKCS#8 PEM, readable by this user alone where the file system can say so. */
function writeSecret(path: string, key: KeyObject): void {
  writeOwnerOnlyFile(path, key.export({ type: "pkcs8", format: "pem" }).toString())
}

/** The Kafka port as compose resolves it (the shell over `.env`), else the default. */
export function kafkaPort(cwd: string, shell: NodeJS.ProcessEnv = process.env): number {
  return readComposeEnvInt(cwd, KAFKA_PORT_ENV, shell) ?? DEFAULT_KAFKA_PORT
}

/** Whether the Postgres image this stack runs, in `cwd`'s environment, can open the Kafka listener. */
function stackImageServesKafka(config: SupatypeProjectConfig, cwd: string): boolean {
  return imageServesKafka(postgresImageFor(config, cwd).ref ?? RELEASE_IMAGES.postgres)
}

/**
 * Whether the stack's compose file opens the Kafka port: the schema declares a topic, the stack
 * runs its own database, and that database's image can listen.
 */
export function composeOpensKafka(config: SupatypeProjectConfig, cwd: string, topics: boolean): boolean {
  return topics && !usesExternalDatabase(config) && stackImageServesKafka(config, cwd)
}

/**
 * What `dev` and `self-host up` say about the Kafka port: how to connect, or why there is none.
 * Nothing when the schema declares no topic, or for an external database, which is not this
 * stack's to open.
 */
export function kafkaStackLines(config: SupatypeProjectConfig, cwd: string): string[] {
  if (usesExternalDatabase(config) || !projectHasTopics(cwd, config)) return []
  if (!stackImageServesKafka(config, cwd)) {
    return [`Kafka: this Postgres image has no Kafka listener; supatype/postgres ${KAFKA_LISTENER_SINCE} or later opens one.`]
  }
  return kafkaConnectLines(cwd, kafkaPort(cwd))
}

/**
 * How to connect a Kafka client to this stack, one line each, for the dev banner. Names the admin
 * role as the login that works on a fresh project; any role with a password and grants on a topic
 * works as well.
 */
export function kafkaConnectLines(cwd: string, port: number): string[] {
  return [
    `Kafka: bootstrap ${KAFKA_ADVERTISED_HOST}:${port}, SASL_SSL with SASL mechanism PLAIN, CA ${kafkaTlsPaths(cwd).caCert}`,
    "Kafka login: a Postgres role and its password, for example POSTGRES_USER and POSTGRES_PASSWORD from .env; the topic name is topics.<topic>_q",
  ]
}
