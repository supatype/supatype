import React from "react"
import { APP_MCP_MAX_OUTPUT_BYTES, appMcpTools, type AppMcpTool, type ToolInputSchema } from "@supatype/shared/mcp-app-tools"
import type { ModelConfig } from "../config.js"
import { useMcpConfig } from "../hooks/useMcpConfig.js"
import { Badge, Button, Card, LoadingSettingsCard, Table, Td, Th } from "../components/ui.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { completeModel, type McpModelEntry } from "../lib/app-mcp-model.js"
import { isOperationOff, type DisabledOperations } from "../lib/app-mcp-config.js"
import { schemaRows } from "../lib/tool-schema-rows.js"

/** The operation a tool performs: `task_list` and `task_get` read, `task_delete` deletes. */
function operationOf(tool: AppMcpTool, prefix: string): string {
  const verb = tool.name.slice(prefix.length + 1)
  return verb === "list" || verb === "get" ? "read" : verb
}

/** A tool's schema as a table of its properties; nothing when it has none. */
function SchemaTable({ title, schema }: { title: string; schema: ToolInputSchema }): React.ReactElement {
  const rows = schemaRows(schema)
  return (
    <div>
      <h3 className="px-4 pt-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h3>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-xs text-muted-foreground">Takes nothing.</p>
      ) : (
        <Table>
          <thead>
            <tr className="border-b border-border">
              <Th>Property</Th>
              <Th>Type</Th>
              <Th>Required</Th>
              <Th>Description</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.path} className="border-b border-border last:border-0">
                <Td><code className="font-mono text-xs">{row.path}</code></Td>
                <Td className="font-mono text-xs">{row.type}</Td>
                <Td>{row.required ? "yes" : ""}</Td>
                <Td className="text-xs text-muted-foreground">{row.description}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  )
}

/** The hints a tool sets to true, as badges. */
function Annotations({ tool }: { tool: AppMcpTool }): React.ReactElement {
  const hints = Object.entries(tool.annotations).flatMap(([hint, value]) => (value === true ? [hint] : []))
  return <>{hints.map((hint) => <Badge key={hint} variant="blue">{hint}</Badge>)}</>
}

/** One tool: its name, what it says about itself, and the schemas an agent is told. */
function ToolCard({ tool, off }: { tool: AppMcpTool; off: boolean }): React.ReactElement {
  return (
    <Card className="overflow-x-auto">
      <div className="px-4 py-3 border-b border-border space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <code className="text-sm font-mono font-semibold">{tool.name}</code>
          <Annotations tool={tool} />
          {off ? <Badge variant="red">Switched off</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">{tool.description}</p>
      </div>
      <SchemaTable title="Input" schema={tool.inputSchema} />
      {tool.outputSchema !== undefined ? (
        <>
          <SchemaTable title="Output" schema={tool.outputSchema} />
          <p className="px-4 pb-3 text-xs text-muted-foreground">
            An answer is capped at {APP_MCP_MAX_OUTPUT_BYTES} bytes. A list that is cut says so and gives a cursor for the next page.
          </p>
        </>
      ) : null}
    </Card>
  )
}

/** Said above a keyless model's tools: the server lists them, but cannot act on one record. */
function NoKeyNotice(): React.ReactElement {
  return (
    <Card className="px-4 py-3 text-sm text-muted-foreground">
      This model has no key, so a single record cannot be addressed: the get, update, delete and publish tools refuse every call, and list
      cannot be paged with a cursor. Give the model a primary key to use them.
    </Card>
  )
}

function ToolList({ entry, disabled }: { entry: McpModelEntry; disabled: DisabledOperations }): React.ReactElement {
  const model = completeModel(entry)
  const tools = appMcpTools({ models: [model] }).filter((tool) => tool.name !== "whoami")
  return (
    <>
      {model.key.length === 0 ? <NoKeyNotice /> : null}
      {tools.map((tool) => (
        <ToolCard key={tool.name} tool={tool} off={isOperationOff(disabled, model.model, operationOf(tool, model.tool_prefix))} />
      ))}
    </>
  )
}

/**
 * The model's app MCP tools as an agent sees them, from the data the server serves: each tool's
 * description, hints, input schema and output schema, and which are switched off at runtime.
 */
export function ModelMcpDocs({ model }: { model: ModelConfig }): React.ReactElement {
  const state = useMcpConfig()
  const entry = state.config?.models.find((candidate) => candidate.table === model.tableName)
  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-lg font-semibold">{model.label}, App MCP</h1>
        <p className="text-sm text-muted-foreground mt-1">
          The tools your app&apos;s users&apos; agents are given for this model, at <code className="font-mono">/mcp/v1</code>.
        </p>
      </div>
      {state.error !== null ? (
        <div className="flex items-center gap-3">
          <ErrorBanner message={`Failed to load tools: ${state.error}`} />
          <Button size="xs" onClick={state.retry}>Retry</Button>
        </div>
      ) : null}
      {state.loading ? <LoadingSettingsCard rows={3} /> : null}
      {state.config !== null && entry === undefined ? (
        <Card className="px-4 py-10 text-center text-sm text-muted-foreground">
          This model has no <code className="font-mono">mcp</code> block, so the app MCP serves no tools for it.
        </Card>
      ) : null}
      {state.config !== null && entry !== undefined ? <ToolList entry={entry} disabled={state.config.disabled_operations} /> : null}
    </div>
  )
}
