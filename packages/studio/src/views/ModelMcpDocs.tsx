import React, { useMemo } from "react"
import { childRelations, confirmsChildDeletes, modelMcpTools, type AppMcpTool, type NestedRelation } from "@supatype/shared/mcp-app-tools"
import type { ModelConfig } from "../config.js"
import { useMcpConfig } from "../hooks/useMcpConfig.js"
import { Badge, Button, Card, LoadingSettingsCard, Table, Td, Th } from "../components/ui.js"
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

/** The relations a model's create and update tools write children through: what each one is, may do, and how far it reaches. */
function ChildrenCard({ relations }: { relations: NestedRelation[] }): React.ReactElement | null {
  if (relations.length === 0) return null
  return (
    <Card className="overflow-x-auto">
      <h2 className="px-4 pt-3 text-sm font-semibold">Children</h2>
      <p className="px-4 pt-1 text-xs text-muted-foreground">
        The create and update tools can write these records together with this one, in one transaction.
      </p>
      <Table>
        <thead>
          <tr className="border-b border-border">
            <Th>Relation</Th>
            <Th>Child model</Th>
            <Th>Operations</Th>
            <Th>Most per call</Th>
          </tr>
        </thead>
        <tbody>
          {relations.map((relation) => (
            <tr key={relation.child.field} className="border-b border-border last:border-0">
              <Td><code className="font-mono text-xs">{relation.child.field}</code></Td>
              <Td>{relation.model.model}</Td>
              <Td className="space-x-1">{relation.ops.map((op) => <Badge key={op} variant="blue">{op}</Badge>)}</Td>
              <Td>{relation.max}</Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {relations.map((relation) => (
        <p key={relation.child.field} className="px-4 pb-2 text-xs text-muted-foreground">
          {relation.child.field}: the link to the parent ({relation.child.foreign_key.join(", ")}) is filled in for you, so it is never sent.
          {confirmsChildDeletes(relation) ? " Deleting these children asks first, because the child model confirms deletes." : ""}
        </p>
      ))}
    </Card>
  )
}

function ToolList({ entry, models, disabled }: { entry: McpModelEntry; models: McpModelEntry[]; disabled: DisabledOperations }): React.ReactElement {
  const model = useMemo(() => completeModel(entry), [entry])
  const all = useMemo(() => models.map(completeModel), [models])
  const relations = useMemo(() => childRelations(model, all), [model, all])
  const tools = useMemo(() => modelMcpTools(model, all, relations), [model, all, relations])
  return (
    <>
      {model.key.length === 0 ? <NoKeyNotice /> : null}
      <ChildrenCard relations={relations} />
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
      {state.config !== null && entry !== undefined ? <ToolList entry={entry} models={state.config.models} disabled={state.config.disabled_operations} /> : null}
    </div>
  )
}
