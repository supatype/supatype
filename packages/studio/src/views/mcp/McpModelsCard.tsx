import React from "react"
import { Badge, Card, Switch, Table, Td, Th } from "../../components/ui.js"
import {
  isEverythingOff,
  isModelOff,
  isOperationOff,
  withEverythingOff,
  withModelOff,
  withOperationOff,
  type DisabledOperations,
  type McpModelDeclaration,
} from "../../lib/app-mcp-config.js"

/** The switch as the page holds it, and what to do with a new one. */
export interface SwitchBinding {
  disabled: DisabledOperations
  /** True while a save is in flight, so a second click does not race the first. */
  busy: boolean
  onChange: (next: DisabledOperations) => void
}

/** One operation of one model: its badge, and the switch that takes it away. */
function OperationToggle({ model, op, binding }: { model: McpModelDeclaration; op: string; binding: SwitchBinding }): React.ReactElement {
  const off = isOperationOff(binding.disabled, model.model, op)
  return (
    <span className="inline-flex items-center gap-1.5 mr-3">
      <Badge variant={off ? "outline" : "green"}>{op}</Badge>
      <Switch
        checked={!off}
        label={`${model.model} ${op}`}
        disabled={binding.busy || isEverythingOff(binding.disabled)}
        onChange={(on) => { binding.onChange(withOperationOff(binding.disabled, model, { op, off: !on })) }}
      />
    </span>
  )
}

function ModelRow({ model, binding }: { model: McpModelDeclaration; binding: SwitchBinding }): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0">
      <Td className="font-medium">{model.model}</Td>
      <Td>{model.operations.map((op) => <OperationToggle key={op} model={model} op={op} binding={binding} />)}</Td>
      <Td className="text-right">
        <Switch
          checked={!isModelOff(binding.disabled, model)}
          label={`${model.model} all operations`}
          disabled={binding.busy || isEverythingOff(binding.disabled)}
          onChange={(on) => { binding.onChange(withModelOff(binding.disabled, model.model, !on)) }}
        />
      </Td>
    </tr>
  )
}

/** The card's heading: what it is for, and the switch that turns the whole app MCP off at once. */
function ModelsHeader({ binding }: { binding: SwitchBinding }): React.ReactElement {
  return (
    <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-4">
      <div>
        <h2 className="text-sm font-semibold">Exposed models</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          The schema decides what is exposed. These switches can only turn it off, for an incident, without a push.
        </p>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-xs text-muted-foreground">All off</span>
        <Switch
          checked={isEverythingOff(binding.disabled)}
          label="Turn everything off"
          disabled={binding.busy}
          onChange={(off) => { binding.onChange(withEverythingOff(off)) }}
        />
      </div>
    </div>
  )
}

/** Each model the schema exposes to the app MCP, its operations, and the narrow-only switches. */
export function McpModelsCard({ models, binding }: { models: McpModelDeclaration[]; binding: SwitchBinding }): React.ReactElement {
  return (
    <Card className="overflow-x-auto">
      <ModelsHeader binding={binding} />
      {models.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">
          No model has an <code className="font-mono">mcp</code> block, so the app MCP serves no tools.
        </p>
      ) : (
        <Table>
          <thead>
            <tr className="border-b border-border bg-muted/40">
              <Th>Model</Th>
              <Th>Operations</Th>
              <Th className="text-right">On</Th>
            </tr>
          </thead>
          <tbody>{models.map((m) => <ModelRow key={m.model} model={m} binding={binding} />)}</tbody>
        </Table>
      )}
    </Card>
  )
}
