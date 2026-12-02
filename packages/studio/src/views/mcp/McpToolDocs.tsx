import React from "react"
import { APP_MCP_MAX_OUTPUT_BYTES, customTool, type AppMcpTool, type ToolInputSchema } from "@supatype/shared/mcp-app-tools"
import type { ManifestMcpTool } from "@supatype/shared"
import { Badge, Card, Table, Td, Th } from "../../components/ui.js"
import { isToolOff, type DisabledOperations } from "../../lib/app-mcp-config.js"
import { schemaRows } from "../../lib/tool-schema-rows.js"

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
export function ToolCard({ tool, off }: { tool: AppMcpTool; off: boolean }): React.ReactElement {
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

/** The custom tools as an agent sees them: each one's description, hints and input schema, and which are switched off. */
export function McpToolDocs({ tools, disabled }: { tools: ManifestMcpTool[]; disabled: DisabledOperations }): React.ReactElement | null {
  if (tools.length === 0) return null
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold">Custom tool reference</h2>
      {tools.map((tool) => <ToolCard key={tool.name} tool={customTool(tool)} off={isToolOff(disabled, tool.name)} />)}
    </div>
  )
}
