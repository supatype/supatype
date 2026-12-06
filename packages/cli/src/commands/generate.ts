import type { Command } from "commander"
import { loadConfig, loadSchemaAst } from "../config.js"
import { hooksPathFromProject, preferredFunctionsPathFromProject, schemaPathFromProject } from "../project-config.js"
import { writeMcpToolsModule } from "../mcp-tools-generator.js"
import { writeHooksModule } from "../model-hooks.js"
import { ENGINE_FALLBACK, generatedFilesEngine } from "../generated-files-engine.js"
import { fetchAdminDocumentOrSay } from "../admin-document.js"
import { projectOutputPaths, writeGeneratedTypes } from "../type-generation.js"
import { error, info } from "../ui/messages.js"
import { errorMessage } from "../error-message.js"
import { upgradeNextRuntimeEnvRoute } from "../init-next-runtime-env.js"

export function registerGenerate(program: Command): void {
  program
    .command("generate")
    .description("Regenerate TypeScript types without running a migration")
    .action(async () => {
      try {
        for (const message of await generateTypes(process.cwd(), () => info("Loading schema..."))) info(message)
      } catch (err) {
        error(errorMessage(err))
        process.exit(1)
      }
    })
}

/**
 * `supatype generate` as data: the messages saying what was written. `beforeLoad` runs once the
 * Next.js route is upgraded and before the schema loads, for the command's progress line.
 */
export async function generateTypes(cwd: string, beforeLoad?: () => void): Promise<string[]> {
  // Before the schema, so a schema that fails to load does not keep a broken route (RB6).
  upgradeNextRuntimeEnvRoute(cwd)
  beforeLoad?.()
  return regenerateTypes(cwd)
}

/**
 * What `supatype generate` writes: the generated types and client, and the hook handler types.
 * The messages to print; throws when the types cannot be written. `adopt` runs it after declaring
 * an adopted column.
 */
export async function regenerateTypes(cwd: string): Promise<string[]> {
  const config = loadConfig(cwd)
  const schemaPath = schemaPathFromProject(config, cwd)
  const ast = loadSchemaAst(schemaPath, cwd)
  // The host engine, as Docker dev's refresh uses it, the image only when it cannot be fetched
  // (generated-files-engine.ts). Shared with push, which used to delegate the writing to the engine
  // and produce no files.
  const choice = await generatedFilesEngine(cwd, config)
  // The model details come from the engine's admin document. When it cannot be had they are not
  // written, and the command says so: a models.ts left from the last run describes an older schema.
  const admin = await fetchAdminDocumentOrSay(ast, (message) => console.warn(`[supatype] ${message}`), choice.engine)
  const written = await writeGeneratedTypes({ cwd, ast, admin, ...projectOutputPaths(config.output), engine: choice.engine })
  if (choice.fellBack !== undefined) console.warn(`[supatype] ${ENGINE_FALLBACK}: ${choice.fellBack}`)
  const hooksPath = writeHooksModule(cwd, hooksPathFromProject(config, cwd), ast)
  const toolsPath = writeMcpToolsModule(cwd, preferredFunctionsPathFromProject(config, cwd), ast)
  return [
    ...written,
    ...(hooksPath === null ? [] : [`Hook handler types written to ${hooksPath}`]),
    ...(toolsPath === null ? [] : [`MCP tool handler types written to ${toolsPath}`]),
  ]
}
