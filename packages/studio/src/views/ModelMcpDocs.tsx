import React from "react"
import { appMcpTools, type AppMcpTool } from "@supatype/shared/mcp-app-tools"
import type { ModelConfig } from "../config.js"
import { useMcpConfig } from "../hooks/useMcpConfig.js"
import { Button, Card, LoadingSettingsCard } from "../components/ui.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { completeModel, type McpModelEntry } from "../lib/app-mcp-model.js"
import { isOperationOff, type DisabledOperations } from "../lib/app-mcp-config.js"
import { ToolCard } from "./mcp/McpToolDocs.js"

/** The operations a tool needs: `task_list` and `task_get` read, `task_delete` deletes, `task_bulk` creates and updates. */
function operationsOf(tool: AppMcpTool, prefix: string): string[] {
  const verb = tool.name.slice(prefix.length + 1)
  if (verb === "list" || verb === "get") return ["read"]
  return verb === "bulk" ? ["create", "update"] : [verb]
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
        <ToolCard key={tool.name} tool={tool} off={operationsOf(tool, model.tool_prefix).some((op) => isOperationOff(disabled, model.model, op))} />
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
