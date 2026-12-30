/**
 * Which calls an isolate's CPU is held against (shared-cpu.ts), with the reports written out.
 *
 * Run with `deno task test` from packages/functions-worker.
 */

import { MAX_SHARERS, SharedCpu } from "../shared-cpu.ts"
import { expectEqual } from "./worker-harness.ts"

const LIMIT = 2000

function expectOverAt(shared: SharedCpu, cpuMs: number, what: string): void {
  expectEqual(shared.overspent(cpuMs - 1, LIMIT), false, `${what}: just under`)
  expectEqual(shared.overspent(cpuMs, LIMIT), true, `${what}: at the limit`)
}

Deno.test("one call alone is over at the limit, whatever ran before it", () => {
  const shared = new SharedCpu()
  shared.begin()()
  shared.report(1400)
  shared.begin()
  expectOverAt(shared, 3400, "before a report")
  shared.report(3300)
  expectOverAt(shared, 3400, "after most of it was used in one go")
})

Deno.test("calls open together are over only when one must have used the limit", () => {
  const shared = new SharedCpu()
  for (let call = 0; call < 3; call++) shared.begin()
  expectOverAt(shared, 3 * LIMIT, "three calls")
})

Deno.test("many calls add up to no more than the cap, open or ended", () => {
  const waiting = new SharedCpu()
  for (let call = 0; call < 200; call++) waiting.begin()
  expectOverAt(waiting, MAX_SHARERS * LIMIT, "200 calls open")

  const stream = new SharedCpu()
  stream.begin()
  for (let call = 1; call <= 200; call++) {
    stream.begin()()
    stream.report(call)
  }
  expectOverAt(stream, MAX_SHARERS * LIMIT, "200 calls ended beside a stream")
})

Deno.test("a call that ended while another ran counts until that one ends too", () => {
  const shared = new SharedCpu()
  const endFirst = shared.begin()
  shared.begin()()
  shared.report(1000)
  expectOverAt(shared, 2 * LIMIT, "the short call may have used some")
  shared.report(3000)
  shared.begin()
  endFirst()
  shared.report(3500)
  expectOverAt(shared, 3000 + 2 * LIMIT, "the first and the last share it since 3000")
})

Deno.test("with no call open nothing is over", () => {
  const shared = new SharedCpu()
  shared.begin()()
  expectEqual(shared.overspent(100_000, LIMIT), false, "idle")
})
