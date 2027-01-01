import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { describe, expect, it } from "vitest"
import { isEmailBlock } from "../src/email/blocks.js"
import { EmailRenderError, renderEmail } from "../src/email/index.js"
import { isArrayOf, isJsonObject, isRecordOf, isShape, isString, isUnknown, optional } from "../src/json.js"

// The same two hashes are in the server's `internal/emailrender` test. A change to either file has to
// be copied to the other repository and recorded on both sides.
const HASHES = {
  "../src/email/blocks.json": "99a18a17f6182e443e751efb443962c10746cad42e436e9aa640122042f5cd43",
  "fixtures/email-render.json": "b8a6d5c92b5f6abc2ff0cc6c5294d36ab4cfe9bf43bde4b56e2eac030a3644ad",
}

const isFile = isShape({
  pictures: isRecordOf(isString),
  cases: isArrayOf(isShape({
    name: isString,
    design: isUnknown,
    tags: isArrayOf(isString),
    values: isRecordOf(isUnknown),
    custom: optional(isArrayOf(isEmailBlock)),
    expect: isRecordOf(isString),
  })),
})

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8")

/** Turns the fixtures' `$repeat` and `$bigint` into the values they stand for. */
function expand(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expand)
  if (!isJsonObject(value)) return value
  const { $bigint: big, $repeat: repeat } = value
  if (typeof big === "string") return BigInt(big)
  if (Array.isArray(repeat)) return String(repeat[0]).repeat(Number(repeat[1]))
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, expand(entry)]))
}

const parsed: unknown = JSON.parse(read("fixtures/email-render.json"))
if (!isJsonObject(parsed) || !isFile(parsed)) throw new Error("fixtures/email-render.json is not shaped as the test reads it")
const { pictures, cases } = parsed

describe("the sample emails shared with the server", () => {
  it.each(cases)("$name", ({ design, tags, values, custom, expect: wanted }) => {
    const draw = (): unknown => {
      try {
        return renderEmail(expand(design), {
          tags,
          values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, expand(value)])),
          pictureUrl: ({ bucket, path }) => pictures[`${bucket}/${path}`] ?? null,
          ...(custom !== undefined && { blocks: custom }),
        })
      } catch (error) {
        if (!(error instanceof EmailRenderError)) throw error
        return { error: error.kind, detail: error.detail.slice(0, wanted["detail"]?.length) }
      }
    }
    expect(draw()).toEqual(wanted)
  })

  it.each(Object.entries(HASHES))("%s is the recorded file", (path, hash) => {
    expect(createHash("sha256").update(read(path).replaceAll("\r\n", "\n")).digest("hex")).toBe(hash)
  })
})
