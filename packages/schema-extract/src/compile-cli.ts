/**
 * `supatype-schema-compile`: one request in, one line of JSON out as the last line of stdout.
 *
 * The request is read from `--request-dir <dir>` (gzipped parts, as Cloud's Job mounts it) or, with no
 * such argument, from plain JSON on stdin. Exits 0 for every answer, a refusal included. A non-zero
 * exit means the process crashed, which the caller reports as a failed Job, never as something the
 * agent got wrong.
 */
import { compileSchema } from "./compile.js"
import { readRequest } from "./compile-input.js"

const DEFAULT_TYPES_ROOT = "/opt/supatype-types"

function main(): void {
  const raw = readRequest(process.argv.slice(2))
  const typesRoot = process.env["SUPATYPE_TYPES_ROOT"] ?? DEFAULT_TYPES_ROOT
  process.stdout.write(`${JSON.stringify(compileSchema(raw, { typesRoot }))}\n`)
}

main()
