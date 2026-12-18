/**
 * `supatype-schema-compile`: one request in, one line of JSON out as the last line of stdout.
 *
 * The request is read from `--request-dir <dir>` (gzipped parts, as Cloud's Job mounts it) or, with no
 * such argument, from plain JSON on stdin. Exits 0 for every answer, a refusal included. A non-zero
 * exit means the process crashed, which the caller reports as a failed Job, never as something the
 * agent got wrong.
 *
 * A request with `config: { path }` also reads the sent supatype.config.ts (compile-config.ts) and puts
 * it on the line as `config` (plain JSON) or `config_error` (why there is none).
 */
import { answerRequest } from "./compile.js"
import { readRequest } from "./compile-input.js"
import { resultLine } from "./compile-request.js"

function main(): void {
  const raw = readRequest(process.argv.slice(2))
  process.stdout.write(`${resultLine(answerRequest(raw))}\n`)
}

main()
