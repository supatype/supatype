/**
 * SHA-256 and HMAC-SHA256, computed at once, for the check in call-signature.ts.
 *
 * `crypto.subtle` answers through a promise, and function code, which shares this process, can
 * replace what a promise resolves to (`Promise.prototype.then`). This calls nothing that can be
 * replaced after this module is evaluated: it reads and writes typed array elements and calls the
 * functions it is given. It never asks a typed array for its `length`, which is a getter on a
 * prototype: a replaced one would be handed the array itself, and here that can be the key.
 */

const Words = Int32Array
const Bytes = Uint8Array

/** What is hashed: how many bytes there are, and the one at an index. */
export interface ByteSource {
  size: number
  at: (index: number) => number
}

/** How long a digest is, in bytes. */
export const DIGEST_BYTES = 32
const BLOCK_BYTES = 64

const K = new Words([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const rotate = (x: number, by: number): number => (x >>> by) | (x << (32 - by))

/** Byte `i` of the padded message of `source`, `total` bytes long: its bytes, 0x80, zeros, the bit length. */
function paddedByte(source: ByteSource, i: number, total: number): number {
  if (i < source.size) return source.at(i) & 255
  if (i === source.size) return 0x80
  // The bit length fills the last eight bytes; nothing hashed here needs the upper four.
  return i < total - 4 ? 0 : ((source.size * 8) >>> ((total - 1 - i) * 8)) & 255
}

/** The message schedule of the 64 byte block at `start`. */
function schedule(w: Int32Array, source: ByteSource, start: number, total: number): void {
  for (let t = 0; t < 16; t++) {
    let word = 0
    for (let b = 0; b < 4; b++) word = (word << 8) | paddedByte(source, start + t * 4 + b, total)
    w[t] = word
  }
  for (let t = 16; t < 64; t++) {
    const x = w[t - 15]!
    const y = w[t - 2]!
    const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3)
    const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10)
    w[t] = (w[t - 16]! + s0 + w[t - 7]! + s1) | 0
  }
}

/** Folds one scheduled block into the eight words of `state`. */
function compress(state: Int32Array, w: Int32Array): void {
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!
  let e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!
  for (let t = 0; t < 64; t++) {
    const t1 = (h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + ((e & f) ^ (~e & g)) + K[t]! + w[t]!) | 0
    const t2 = ((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
    h = g, g = f, f = e, e = (d + t1) | 0
    d = c, c = b, b = a, a = (t1 + t2) | 0
  }
  state[0] = state[0]! + a, state[1] = state[1]! + b, state[2] = state[2]! + c, state[3] = state[3]! + d
  state[4] = state[4]! + e, state[5] = state[5]! + f, state[6] = state[6]! + g, state[7] = state[7]! + h
}

/** The digest of `source`. */
export function sha256(source: ByteSource): Uint8Array {
  const state = new Words(8)
  state[0] = 0x6a09e667, state[1] = 0xbb67ae85, state[2] = 0x3c6ef372, state[3] = 0xa54ff53a
  state[4] = 0x510e527f, state[5] = 0x9b05688c, state[6] = 0x1f83d9ab, state[7] = 0x5be0cd19
  const w = new Words(64)
  const total = ((source.size + 9 + 63) >> 6) << 6
  for (let start = 0; start < total; start += BLOCK_BYTES) {
    schedule(w, source, start, total)
    compress(state, w)
  }
  const digest = new Bytes(DIGEST_BYTES)
  for (let i = 0; i < DIGEST_BYTES; i++) digest[i] = state[i >> 2]! >>> (24 - (i % 4) * 8)
  return digest
}

/** `block`, one block long, followed by `rest`. */
const after = (block: Uint8Array, rest: ByteSource): ByteSource => ({
  size: BLOCK_BYTES + rest.size,
  at: (i) => (i < BLOCK_BYTES ? block[i]! : rest.at(i - BLOCK_BYTES)),
})

/**
 * HMAC-SHA256 (RFC 2104) under `key`, which only the function returned holds. Make it before any
 * function code is imported: `key` is read here, and not again.
 */
export function hmacSha256(key: Uint8Array): (message: ByteSource) => Uint8Array {
  const whole: ByteSource = { size: key.length, at: (i) => key[i]! }
  const digested = sha256(whole)
  const long = whole.size > BLOCK_BYTES
  const used: ByteSource = long ? { size: DIGEST_BYTES, at: (i) => digested[i]! } : whole
  const inner = new Bytes(BLOCK_BYTES)
  const outer = new Bytes(BLOCK_BYTES)
  for (let i = 0; i < BLOCK_BYTES; i++) {
    const byte = i < used.size ? used.at(i) : 0
    inner[i] = byte ^ 0x36
    outer[i] = byte ^ 0x5c
  }
  return (message) => {
    const digest = sha256(after(inner, message))
    return sha256(after(outer, { size: DIGEST_BYTES, at: (i) => digest[i]! }))
  }
}
