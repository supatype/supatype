import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { extractSchemaAstFromTypes } from "../../src/type-extractor.js"

/** The AST of one schema file holding `source`, from a folder that is gone again afterwards. */
export function extractSource(source: string): ReturnType<typeof extractSchemaAstFromTypes> {
  const dir = mkdtempSync(join(tmpdir(), "supatype-extract-"))
  try {
    const schemaPath = join(dir, "schema.ts")
    writeFileSync(schemaPath, source, "utf8")
    return extractSchemaAstFromTypes(schemaPath, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
