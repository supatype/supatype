import { describe, expect, it, vi } from "vitest"
import { createClient } from "../src/index.js"
import { getErrorCodesByCategory, getErrorDocumentation } from "../src/error-codes-doc.js"
import { ErrorCodes, FunctionErrorCodes } from "../src/errors.js"

/** What the functions worker answers when a call passes its time limit. */
const WORKER_TIMEOUT = {
  error: "function_timeout",
  code: "function_timeout",
  message: "The function did not finish within 200 ms",
}

describe("function timeout error code", () => {
  it("the constant is the code the worker answers with", () => {
    expect(FunctionErrorCodes.FUNCTION_TIMEOUT).toBe(WORKER_TIMEOUT.code)
    expect(ErrorCodes.Functions).toBe(FunctionErrorCodes)
  })

  it("the documentation has an entry for the code, as a 504 in the functions category", () => {
    const entry = getErrorDocumentation(FunctionErrorCodes.FUNCTION_TIMEOUT)
    expect(entry?.httpStatus).toBe(504)
    expect(entry?.category).toBe("functions")
    expect(getErrorCodesByCategory("functions").map((e) => e.code)).toEqual(["function_timeout"])
  })

  it("functions.invoke surfaces the code and status of a worker timeout", async () => {
    const answer = new Response(JSON.stringify(WORKER_TIMEOUT), {
      status: 504,
      headers: { "Content-Type": "application/json" },
    })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer))
    const client = createClient({ url: "http://127.0.0.1:9", anonKey: "x", retry: false })
    const { data, error } = await client.functions.invoke("slow")
    vi.unstubAllGlobals()
    expect(data).toBeNull()
    expect(error?.status).toBe(504)
    expect(error?.code).toBe(FunctionErrorCodes.FUNCTION_TIMEOUT)
  })
})
