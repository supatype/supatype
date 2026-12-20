/**
 * Add the two server environment lines the Shopify mock test needs to a rendered compose file:
 * the integration address guard off for the compose network, and the test CA for the mock host.
 *
 * Usage: node patch-shopify-compose.mjs <compose.yml> <ca-path-inside-project>
 */
import { readFileSync, writeFileSync } from "node:fs"

const [composePath, caPath] = process.argv.slice(2)
if (composePath === undefined || caPath === undefined) {
  console.error("usage: node patch-shopify-compose.mjs <compose.yml> <ca-path-inside-project>")
  process.exit(2)
}

const lines = readFileSync(composePath, "utf8").split(/\r?\n/)
const serverAt = lines.findIndex((line) => /^  server:\s*$/.test(line))
if (serverAt < 0) throw new Error("compose file has no server service")
let environmentAt = -1
for (let i = serverAt + 1; i < lines.length; i += 1) {
  if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[i]) && !/^    /.test(lines[i])) break
  if (/^    environment:\s*$/.test(lines[i])) {
    environmentAt = i
    break
  }
}
if (environmentAt < 0) throw new Error("server service has no environment block")
if (!lines.some((line) => line.includes("SUPATYPE_INTEGRATIONS_ALLOW_PRIVATE_ADDRESSES:"))) {
  lines.splice(
    environmentAt + 1,
    0,
    "      # Added by tests/integration/scripts/shopify-e2e.sh for the mock Shopify host.",
    '      SUPATYPE_INTEGRATIONS_ALLOW_PRIVATE_ADDRESSES: "true"',
    `      SSL_CERT_FILE: "/project/${caPath}"`,
  )
}
writeFileSync(composePath, `${lines.join("\n")}\n`, "utf8")
