import type { ServerResponse } from "node:http"
import { route, sendJson, HttpError } from "../http.js"
import type { RouteHandler } from "../http.js"
import { assertProject } from "../project.js"
import { studioCaller } from "../studio-caller.js"
import { callServer, serverAdmin } from "../server-admin-client.js"

/**
 * The content rebuild routes, the same five paths Cloud serves, each relayed to the project
 * server's `/admin/site-rebuilds` route with status and body unchanged.
 *
 *   GET  /projects/:ref/site/rebuilds          the target, state and recent rebuilds
 *   GET  /projects/:ref/site/rebuilds/:id      one rebuild
 *   POST /projects/:ref/site/rebuilds          "Rebuild now"
 *   POST /projects/:ref/site/rebuilds/test     send a test delivery, stored nowhere
 *   POST /projects/:ref/site/rebuilds/resume   resume a paused target
 *
 * Who may act is NOT decided here or by the server's role matrix. Every call is made with the
 * project's service role key, and `studioauth.SiteRebuildAccess` admits the service role for every
 * need, so the server admits whatever this control plane relays. Studio's /platform/v1 is
 * service-role only, which is what gates these routes. The caller's identity headers are forwarded
 * only so the server records who acted; they do not decide whether the call is allowed.
 */

type Routes = Array<{ method: string; pattern: RegExp; handler: RouteHandler }>
type RouteContext = Parameters<RouteHandler>[0]

/** What a rebuild id looks like in a path: one segment, nothing that could reshape the path. */
const REBUILD_ID = /^[0-9A-Za-z-]{1,64}$/

/** Relay `path` on the server and answer with what it said; a server that cannot be reached is a 502. */
async function relay(ctx: RouteContext, path: string, method: string): Promise<void> {
  const body = method === "POST" ? JSON.stringify(ctx.body ?? {}) : undefined
  let upstream: Response
  try {
    upstream = await callServer(serverAdmin(), path, {
      method,
      caller: studioCaller(ctx.req),
      ...(body !== undefined && { body }),
    })
  } catch (err) {
    if (err instanceof HttpError) throw err
    throw new HttpError(502, "gateway_unreachable", "The project server could not be reached")
  }
  await sendUpstream(ctx.res, upstream)
}

/** The server's answer, status and JSON body unchanged. */
async function sendUpstream(res: ServerResponse, upstream: Response): Promise<void> {
  const text = await upstream.text()
  let payload: unknown = {}
  try {
    payload = text === "" ? {} : JSON.parse(text)
  } catch {
    throw new HttpError(502, "gateway_unreachable", "The project server sent an answer that is not JSON")
  }
  sendJson(res, upstream.status, payload)
}

function listPath(ctx: RouteContext): string {
  const limit = new URL(ctx.req.url ?? "/", "http://localhost").searchParams.get("limit")
  return `/admin/site-rebuilds${limit !== null && limit !== "" ? `?limit=${encodeURIComponent(limit)}` : ""}`
}

export function registerSiteRebuildRoutes(routes: Routes): void {
  route(routes, "GET", "/projects/:ref/site/rebuilds", async (ctx) => {
    assertProject(ctx.params["ref"]!)
    await relay(ctx, listPath(ctx), "GET")
  })

  route(routes, "GET", "/projects/:ref/site/rebuilds/:id", async (ctx) => {
    assertProject(ctx.params["ref"]!)
    const id = ctx.params["id"]!
    if (!REBUILD_ID.test(id)) throw new HttpError(404, "not_found", "Rebuild not found")
    await relay(ctx, `/admin/site-rebuilds/${id}`, "GET")
  })

  for (const suffix of ["", "/test", "/resume"]) {
    route(routes, "POST", `/projects/:ref/site/rebuilds${suffix}`, async (ctx) => {
      assertProject(ctx.params["ref"]!)
      await relay(ctx, `/admin/site-rebuilds${suffix}`, "POST")
    })
  }
}
