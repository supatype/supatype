import { createHmac } from "node:crypto"
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"

/**
 * What the drafts integration suites share to talk to a live PostgREST: the stack's address and JWT
 * secret from the environment, a signer for the tokens the auth server would issue, and a proxy
 * that mounts PostgREST at `/rest/v1` as the gateway does.
 *
 * Not named `*.test.ts`, so vitest does not collect it as a suite.
 */
export const restUrl = process.env["SUPATYPE_DRAFTS_REST_URL"]
export const jwtSecret = process.env["SUPATYPE_DRAFTS_JWT_SECRET"]

/** An HS256 token carrying `claims`, signed as the auth server signs one. */
export function token(claims: Record<string, unknown>): string {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString("base64url")
  const unsigned = `${part({ alg: "HS256", typ: "JWT" })}.${part({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 })}`
  return `${unsigned}.${createHmac("sha256", jwtSecret ?? "").update(unsigned).digest("base64url")}`
}

/** Forward `/rest/v1/<rest>` to PostgREST's `/<rest>`, as the gateway mounts it. */
function forward(upstream: URL) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const path = (req.url ?? "/").replace(/^\/rest\/v1/, "")
    const out = request(new URL(path, upstream), { method: req.method, headers: { ...req.headers, host: upstream.host } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers)
      answer.pipe(res)
    })
    out.on("error", () => res.writeHead(502).end())
    req.pipe(out)
  }
}

/** A proxy in front of the stack's PostgREST, listening on a free local port. */
export async function startRestProxy(): Promise<{ server: Server; base: string }> {
  const server = createServer(forward(new URL(restUrl ?? "")))
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address: AddressInfo | string | null = server.address()
  return { server, base: typeof address === "object" && address !== null ? `http://127.0.0.1:${address.port}` : "" }
}
