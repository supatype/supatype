/**
 * `useQuery` hands back the columns the server named as withheld (`X-Supatype-Masked-Fields`), so a
 * table or a form can tell a withheld null from an empty one. A read that names none gives an empty list.
 */

import React from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { act, create } from "react-test-renderer"
import { createClient, type AnyDatabase } from "@supatype/client"
import { SupatypeProvider } from "../src/context.js"
import { useQuery, type UseQueryResult } from "../src/useQuery.js"

function answerWith(header: string | null): void {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify([{ id: 1, salary: null }]), {
    status: 200,
    headers: { "Content-Type": "application/json", ...(header !== null && { "X-Supatype-Masked-Fields": header }) },
  })))
}

async function read(): Promise<UseQueryResult<unknown>> {
  const probe: { result: UseQueryResult<unknown> | null } = { result: null }
  function Probe(): null {
    probe.result = useQuery<AnyDatabase>("employee")
    return null
  }
  const client = createClient<AnyDatabase>({ url: "http://localhost:9999", anonKey: "anon" })
  await act(async () => {
    create(<SupatypeProvider client={client}><Probe /></SupatypeProvider>)
  })
  if (probe.result === null) throw new Error("the hook did not run")
  return probe.result
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("useQuery masked fields", () => {
  it("passes on the columns the server named, with their scope", async () => {
    answerWith("salary=identity, ssn=row")
    const result = await read()
    expect(result.maskedFields).toEqual([{ column: "salary", scope: "identity" }, { column: "ssn", scope: "row" }])
  })

  it("is an empty list when the server named none", async () => {
    answerWith(null)
    const result = await read()
    expect(result.maskedFields).toEqual([])
    expect(result.data).toEqual([{ id: 1, salary: null }])
  })
})
