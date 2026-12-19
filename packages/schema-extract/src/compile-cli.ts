/**
 * `supatype-schema-compile`: one request in, one line of JSON out as the last line of stdout.
 *
 * The request is read from `--request-dir <dir>` (gzipped parts, as Cloud's Job mounts it) or, with no
 * such argument, from plain JSON on stdin. Exits 0 for every answer, a refusal included. A non-zero
 * exit means the process crashed, which the caller reports as a failed Job, never as something the
 * agent got wrong.
 *
 * A request with `config: { path }` and no `entry` is a config-only request: it reads the sent
 * supatype.config.ts (compile-config.ts) and answers { ok: true, configOnly: true, config } or
 * { ok: true, configOnly: true, config_error }. A request with both is refused: a compile never runs
 * the config.
 */
import { answerRequest } from "./compile.js"
import { readRequest } from "./compile-input.js"
import { resultLine } from "./compile-request.js"

function main(): void {
  const raw = readRequest(process.argv.slice(2))
  process.stdout.write(`${resultLine(answerRequest(raw))}\n`)
}

main()
