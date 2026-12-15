/**
 * Uploading a finished build's output archive to Cloud with the one-build Bearer token. The token is
 * never written to logs or error messages, and a non-2xx answer fails the build so it exits non-zero.
 */
import { createOutputArchive } from "./archive.js"

export interface UploadOutputInput {
  outputDir: string
  uploadUrl: string
  token: string
  fetchImpl?: typeof fetch
}

const MAX_ERROR_BODY = 500

function checkedUploadUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("uploadUrl must be a valid HTTP or HTTPS URL")
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("uploadUrl must be a valid HTTP or HTTPS URL")
  }
  return url.toString()
}

/** POSTs the tar.gz output to Cloud with `Authorization: Bearer <token>`. */
export async function uploadOutput(input: UploadOutputInput): Promise<void> {
  if (input.token.trim() === "") throw new Error("The build upload token is empty")
  const url = checkedUploadUrl(input.uploadUrl)
  const archive = createOutputArchive(input.outputDir)
  const doFetch = input.fetchImpl ?? fetch
  const response = await doFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.token.trim()}`, "Content-Type": "application/gzip" },
    body: archive,
  })
  if (!response.ok) {
    const text = (await response.text()).slice(0, MAX_ERROR_BODY)
    throw new Error(`Output upload failed with HTTP ${response.status}${text === "" ? "" : `: ${text}`}`)
  }
}
