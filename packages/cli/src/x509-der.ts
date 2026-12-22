/**
 * Just enough DER to issue the X.509 v3 certificates a local CA needs: an ECDSA P-256 CA and the
 * server certificates it signs. Node can parse a certificate (`X509Certificate`) but not make one,
 * and a dependency for two certificates is more surface than this file.
 *
 * Every certificate carries the extensions a strict verifier asks for (OpenSSL's `-x509_strict`,
 * and Python 3.13's default context): basic constraints, key usage, subject and authority key
 * identifiers, and for a server its names and `serverAuth`.
 */
import { createHash, randomBytes, sign, type KeyObject } from "node:crypto"

/** One DER element: tag, length, content. */
function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content])
}

function derLength(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length])
  const bytes: number[] = []
  for (let rest = length; rest > 0; rest = Math.floor(rest / 256)) bytes.unshift(rest % 256)
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

const sequence = (...items: Buffer[]): Buffer => tlv(0x30, Buffer.concat(items))
const set = (...items: Buffer[]): Buffer => tlv(0x31, Buffer.concat(items))
const octetString = (content: Buffer): Buffer => tlv(0x04, content)
const utf8String = (text: string): Buffer => tlv(0x0c, Buffer.from(text, "utf8"))
const booleanTrue = (): Buffer => tlv(0x01, Buffer.from([0xff]))
/** `[n] EXPLICIT`: a constructed context tag around one element. */
const explicit = (n: number, content: Buffer): Buffer => tlv(0xa0 | n, content)

/** A non-negative INTEGER from big-endian bytes: minimal, with a 0x00 where the top bit is set. */
function unsignedInteger(bytes: Buffer): Buffer {
  let start = 0
  while (start < bytes.length - 1 && bytes[start] === 0) start++
  const trimmed = bytes.subarray(start)
  const first = trimmed[0] ?? 0
  return tlv(0x02, first >= 0x80 ? Buffer.concat([Buffer.from([0]), trimmed]) : trimmed)
}

const smallInteger = (n: number): Buffer => unsignedInteger(Buffer.from([n]))

/** BIT STRING with no unused bits. */
const bitString = (content: Buffer): Buffer => tlv(0x03, Buffer.concat([Buffer.from([0]), content]))

/**
 * A named BIT STRING such as key usage, from its first byte. DER drops trailing zero bits, so the
 * unused-bit count is the number of zero bits below the lowest bit set.
 */
function namedBits(firstByte: number): Buffer {
  let unused = 0
  while (unused < 7 && (firstByte & (1 << unused)) === 0) unused++
  return tlv(0x03, Buffer.from([unused, firstByte]))
}

function oid(dotted: string): Buffer {
  const arcs = dotted.split(".").map(Number)
  const [a = 0, b = 0, ...rest] = arcs
  const body: number[] = [40 * a + b]
  for (const arc of rest) {
    const chunk: number[] = [arc & 0x7f]
    for (let v = Math.floor(arc / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift(0x80 | (v & 0x7f))
    body.push(...chunk)
  }
  return tlv(0x06, Buffer.from(body))
}

/** UTCTime through 2049, GeneralizedTime from 2050, as RFC 5280 4.1.2.5 requires. */
function time(at: Date): Buffer {
  const iso = at.toISOString()
  const digits = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`
  return at.getUTCFullYear() < 2050
    ? tlv(0x17, Buffer.from(digits.slice(2), "ascii"))
    : tlv(0x18, Buffer.from(digits, "ascii"))
}

const OID = {
  commonName: "2.5.4.3",
  ecdsaWithSha256: "1.2.840.10045.4.3.2",
  subjectKeyIdentifier: "2.5.29.14",
  keyUsage: "2.5.29.15",
  subjectAltName: "2.5.29.17",
  basicConstraints: "2.5.29.19",
  authorityKeyIdentifier: "2.5.29.35",
  extKeyUsage: "2.5.29.37",
  serverAuth: "1.3.6.1.5.5.7.3.1",
} as const

const KEY_USAGE = { digitalSignature: 0x80, keyCertSign: 0x04, cRLSign: 0x02 } as const

function name(commonName: string): Buffer {
  return sequence(set(sequence(oid(OID.commonName), utf8String(commonName))))
}

function extension(id: string, critical: boolean, value: Buffer): Buffer {
  return critical ? sequence(oid(id), booleanTrue(), octetString(value)) : sequence(oid(id), octetString(value))
}

/** The raw EC point a P-256 public key's SubjectPublicKeyInfo carries, uncompressed. */
function ecPoint(publicKey: KeyObject): Buffer {
  const jwk = publicKey.export({ format: "jwk" })
  if (jwk.kty !== "EC" || jwk.crv !== "P-256" || jwk.x === undefined || jwk.y === undefined) {
    throw new Error("a local CA certificate needs an ECDSA P-256 key")
  }
  return Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")])
}

/** RFC 5280 4.2.1.2 method 1: SHA-1 of the subject public key's bits. */
export function keyIdentifier(publicKey: KeyObject): Buffer {
  return createHash("sha1").update(ecPoint(publicKey)).digest()
}

/** A host name or an IPv4 address, as a subjectAltName entry. */
function generalName(host: string): Buffer {
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host)
  if (ipv4 === null) return tlv(0x82, Buffer.from(host, "ascii"))
  return tlv(0x87, Buffer.from(ipv4.slice(1).map(Number)))
}

export interface CertificateRequest {
  /** The subject's common name. */
  commonName: string
  /** The subject's public key. */
  publicKey: KeyObject
  /** The issuer's common name; the subject's own for a self-signed CA. */
  issuerName: string
  /** The issuer's public key, for the authority key identifier. */
  issuerPublicKey: KeyObject
  /** The key that signs the certificate. */
  issuerPrivateKey: KeyObject
  notBefore: Date
  notAfter: Date
  /** A CA that signs servers and nothing below them, or a server certificate for `hosts`. */
  role: { kind: "ca" } | { kind: "server"; hosts: readonly string[] }
}

function extensionsFor(request: CertificateRequest): Buffer[] {
  const ids = [
    extension(OID.subjectKeyIdentifier, false, octetString(keyIdentifier(request.publicKey))),
    extension(
      OID.authorityKeyIdentifier,
      false,
      sequence(tlv(0x80, keyIdentifier(request.issuerPublicKey))),
    ),
  ]
  if (request.role.kind === "ca") {
    return [
      extension(OID.basicConstraints, true, sequence(booleanTrue(), smallInteger(0))),
      extension(OID.keyUsage, true, namedBits(KEY_USAGE.keyCertSign | KEY_USAGE.cRLSign)),
      ...ids,
    ]
  }
  return [
    extension(OID.basicConstraints, true, sequence()),
    extension(OID.keyUsage, true, namedBits(KEY_USAGE.digitalSignature)),
    extension(OID.extKeyUsage, false, sequence(oid(OID.serverAuth))),
    extension(OID.subjectAltName, false, sequence(...request.role.hosts.map(generalName))),
    ...ids,
  ]
}

/** A signed X.509 v3 certificate, as PEM. */
export function issueCertificate(request: CertificateRequest): string {
  const serial = randomBytes(16)
  // Positive and non-zero, in at most 20 octets (RFC 5280 4.1.2.2).
  serial[0] = ((serial[0] ?? 0) & 0x7f) | 0x01
  const algorithm = sequence(oid(OID.ecdsaWithSha256))
  const tbs = sequence(
    explicit(0, smallInteger(2)),
    unsignedInteger(serial),
    algorithm,
    name(request.issuerName),
    sequence(time(request.notBefore), time(request.notAfter)),
    name(request.commonName),
    request.publicKey.export({ type: "spki", format: "der" }),
    explicit(3, sequence(...extensionsFor(request))),
  )
  const signature = sign("sha256", tbs, { key: request.issuerPrivateKey, dsaEncoding: "der" })
  const der = sequence(tbs, algorithm, bitString(signature))
  const lines = der.toString("base64").match(/.{1,64}/g) ?? []
  return `-----BEGIN CERTIFICATE-----\n${lines.join("\n")}\n-----END CERTIFICATE-----\n`
}
