/**
 * The nonces of the calls admitted so far, so that no call is admitted twice (call-signature.ts).
 *
 * A nonce is kept only for as long as its call could still be accepted. Function code shares this
 * process and could replace `Map.prototype.has`, so this is a hash table in a typed array, read and
 * written by index. It starts small, grows with the calls of the last minutes, and stops at
 * {@link MAX_SLOTS}: past that, new calls are refused rather than an old one forgotten early. Only a
 * call with a valid signature takes a slot, so nobody without the secret can fill it.
 *
 * The record is this process's own, and that is accepted: a worker started again, or a second replica,
 * would take a signature this one has used, until it expires. Sharing the record would put a store in
 * front of every hook, to stop a replay of one call within its 60 seconds.
 */

const Words = Uint32Array

/** The 128 bits of a nonce. */
export const NONCE_WORDS = 4
/** A slot is a nonce and the last second it is kept, which is 0 in an empty slot. */
const SLOT_WORDS = NONCE_WORDS + 1
const MIN_SLOTS = 1024
/** About 5 MB. Half may be in use, which is over 2,000 calls a second, each kept for a minute. */
const MAX_SLOTS = 1 << 18

interface Table {
  slots: Uint32Array
  capacity: number
  used: number
}

const emptyTable = (capacity: number): Table => ({ slots: new Words(capacity * SLOT_WORDS), capacity, used: 0 })

/** Whether the slot at `at` holds the nonce at `from` in `source`. */
function sameNonce(slots: Uint32Array, at: number, source: Uint32Array, from: number): boolean {
  for (let i = 0; i < NONCE_WORDS; i++) if (slots[at + i] !== source[from + i]) return false
  return true
}

/**
 * Puts the nonce at `from` in `source` into `table`; false when it is there already. A nonce is
 * random, so its first word spreads the slots by itself.
 */
function insert(table: Table, source: Uint32Array, from: number, keptUntil: number): boolean {
  const { slots, capacity } = table
  let slot = source[from]! % capacity
  while (slots[slot * SLOT_WORDS + NONCE_WORDS] !== 0) {
    if (sameNonce(slots, slot * SLOT_WORDS, source, from)) return false
    slot = (slot + 1) % capacity
  }
  const at = slot * SLOT_WORDS
  for (let i = 0; i < NONCE_WORDS; i++) slots[at + i] = source[from + i]!
  slots[at + NONCE_WORDS] = keptUntil
  table.used++
  return true
}

/** The nonces of `old` still kept at `now`, in a table a quarter full of them at most, up to `maxSlots`. */
function withoutExpired(old: Table, now: number, maxSlots: number): Table {
  let live = 0
  for (let at = NONCE_WORDS; at < old.capacity * SLOT_WORDS; at += SLOT_WORDS) if (old.slots[at]! >= now) live++
  let capacity = MIN_SLOTS
  while (capacity < maxSlots && capacity < live * 4) capacity *= 2
  const table = emptyTable(capacity)
  for (let from = 0; from < old.capacity * SLOT_WORDS; from += SLOT_WORDS) {
    const keptUntil = old.slots[from + NONCE_WORDS]!
    if (keptUntil >= now && keptUntil !== 0) insert(table, old.slots, from, keptUntil)
  }
  return table
}

/** Takes a nonce for a call accepted until `keptUntil`; false when it was taken before, or there is no room. */
export type ClaimNonce = (nonce: Uint32Array, keptUntil: number, now: number) => boolean

/** An empty record of used nonces. Times are whole seconds. */
export function makeUsedNonces(maxSlots = MAX_SLOTS): ClaimNonce {
  let table = emptyTable(MIN_SLOTS)
  // Nothing more expires within a second, so a table found full is not gone through again until the next.
  let fullAt = 0
  return (nonce, keptUntil, now) => {
    if (table.used * 2 >= table.capacity) {
      if (fullAt === now) return false
      table = withoutExpired(table, now, maxSlots)
      if (table.used * 2 >= table.capacity) {
        fullAt = now
        return false
      }
    }
    return insert(table, nonce, 0, keptUntil)
  }
}
