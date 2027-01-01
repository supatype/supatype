/** Every call this package makes gives up after this long, so a hook cannot hang a save. */
export const TIMEOUT_MS = 8000

export function send(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
}

export async function jsonOf(source: Request | Response): Promise<unknown> {
  try {
    return await source.json()
  } catch {
    return null
  }
}

export function reply(status: number, message: string): Response {
  return Response.json({ message }, { status })
}
