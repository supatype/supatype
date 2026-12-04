import { describe, expect, it, vi } from "vitest"
import { createClient } from "../src/index.js"
import { getErrorCodesByCategory, getErrorDocumentation } from "../src/error-codes-doc.js"
import { ErrorCodes, FunctionErrorCodes } from "../src/errors.js"

/** What the functions worker answers when it stops a function for its memory or CPU limit. */
const WORKER_LIMIT = {
  error: "WORKER_LIMIT",
  code: "worker_limit",
  reason: "cpu",
  message: "Function \"spin\" was stopped for using too much CPU time",
}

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
    expect(getErrorCodesByCategory("functions").map((e) => e.code)).toEqual(["function_timeout", "worker_limit"])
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

  it("the worker-limit constant is the code the worker answers with, documented as a 546", () => {
    expect(FunctionErrorCodes.WORKER_LIMIT).toBe(WORKER_LIMIT.code)
    expect(getErrorDocumentation(FunctionErrorCodes.WORKER_LIMIT)?.httpStatus).toBe(546)
  })

  it("functions.invoke surfaces the code and status of a stopped function", async () => {
    const answer = new Response(JSON.stringify(WORKER_LIMIT), {
      status: 546,
      headers: { "Content-Type": "application/json" },
    })
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer))
    const client = createClient({ url: "http://127.0.0.1:9", anonKey: "x", retry: false })
    const { data, error } = await client.functions.invoke("spin")
    vi.unstubAllGlobals()
    expect(data).toBeNull()
    expect(error?.status).toBe(546)
    expect(error?.code).toBe(FunctionErrorCodes.WORKER_LIMIT)
  })
})
