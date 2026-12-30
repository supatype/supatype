/**
 * Which copy of a function takes a call, and when it needs another (copies.ts), with the copies
 * written out.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { allBusy, BUSY_SHARE, chooseCopy, STUCK_MS } from "../copies.ts"
import type { Copy } from "../copies.ts"
import { expectEqual } from "./worker-harness.ts"

interface Named extends Copy {
  readonly name: string
}

/** A copy with `inflight` calls that computes for `share` of its time, and has been silent for `silent` ms. */
function copy(name: string, inflight: number, share = 0, silent = 0): Named {
  return { name, inflight, isReady: true, cpuShare: () => share, silentMs: () => silent }
}

const loading = (name: string): Named => ({ ...copy(name, 0), isReady: false })
const busy = BUSY_SHARE + 0.01
const chosen = (...copies: Named[]): string | undefined => chooseCopy(copies, 0)?.name

Deno.test("a call goes to a copy with nothing to do, the oldest first", () => {
  expectEqual(chosen(copy("old", 1), copy("free", 0), copy("newer", 0)), "free", "one in use")
  expectEqual(chosen(copy("old", 0, 1), copy("newer", 0)), "old", "both free, one only just")
})

Deno.test("a burst is spread by the calls each copy has, not by how busy each was last seen", () => {
  expectEqual(chosen(copy("was busy", 1, busy), copy("was free", 4)), "was busy", "chosen")
})

Deno.test("when every copy is busy the one with the fewest calls is shared", () => {
  expectEqual(chosen(copy("a", 5, busy), copy("b", 3, busy), copy("c", 4, busy)), "b", "chosen")
})

Deno.test("a call does not wait for a copy to load while a busy one gets through its calls", () => {
  expectEqual(chosen(copy("busy", 9, busy), loading("new")), "busy", "chosen")
})

Deno.test("a call goes to a stuck copy only when no other has loaded, and waits for one to load only when none has", () => {
  const stuck = copy("stuck", 1, 1, STUCK_MS + 1)
  expectEqual(chosen(stuck, copy("busy", 9, busy)), "busy", "beside a busy one")
  expectEqual(chosen(stuck, loading("new")), "stuck", "beside a loading one")
  expectEqual(chosen(loading("new")), "new", "alone")
  expectEqual(chosen(), undefined, "no copies")
})

Deno.test("calls that wait do not make a copy busy, however many", () => {
  expectEqual(allBusy([copy("a", 500, BUSY_SHARE)], 0), false, "500 waiting")
  expectEqual(allBusy([copy("a", 1, busy)], 0), true, "one computing")
})

Deno.test("another copy is wanted only when every one is busy and none is loading or free", () => {
  expectEqual(allBusy([copy("a", 1, busy), copy("b", 1)], 0), false, "the calls of one wait")
  expectEqual(allBusy([copy("a", 1, busy), copy("b", 0, busy)], 0), false, "one has just finished")
  expectEqual(allBusy([copy("a", 1, busy), loading("b")], 0), false, "one is loading")
  expectEqual(allBusy([], 0), false, "there is none")
})
