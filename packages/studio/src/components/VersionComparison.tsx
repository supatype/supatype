import React from "react"
import type { FieldChange, VersionChildChanges, VersionDiff } from "@supatype/client"
import { Badge, Card, Table, Td, Th } from "./ui.js"

/** A value in a comparison: a dash for none, JSON cut short for an object, else its text. */
function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "-"
  if (typeof value === "object") return JSON.stringify(value).slice(0, 120)
  return String(value)
}

/** The rows of a table of changed columns: each field with what it was and what it is. */
function FieldChangeRows({ changes }: { changes: readonly FieldChange[] }): React.ReactElement {
  return (
    <>
      {changes.map((change) => (
        <tr key={change.field} className="bg-yellow-500/5">
          <Td className="text-muted-foreground">{change.field}</Td>
          <Td className="font-mono text-xs">{formatValue(change.from)}</Td>
          <Td className="font-mono text-xs">{formatValue(change.to)}</Td>
        </tr>
      ))}
    </>
  )
}

/** A child row told by its values, as a line. */
function describeRow(row: Record<string, unknown>): string {
  return Object.entries(row).map(([column, value]) => `${column}: ${formatValue(value)}`).join(", ")
}

/** What changed in one relation: the rows added and removed, and the columns changed in the rest. */
function RelationChanges({ relation, changes }: { relation: string; changes: VersionChildChanges }): React.ReactElement {
  return (
    <div className="px-3 py-2 space-y-1 text-sm" data-relation={relation}>
      <div className="font-medium">{relation}</div>
      {changes.added.map((row) => (
        <div key={`added-${describeRow(row)}`}><Badge variant="green">Added</Badge> <span className="font-mono text-xs">{describeRow(row)}</span></div>
      ))}
      {changes.removed.map((row) => (
        <div key={`removed-${describeRow(row)}`}><Badge variant="red">Removed</Badge> <span className="font-mono text-xs">{describeRow(row)}</span></div>
      ))}
      {changes.changed.map((row) => (
        <div key={`changed-${JSON.stringify(row.key)}`}>
          <Badge variant="yellow">Changed</Badge> <span className="font-mono text-xs">{describeRow(row.key)}</span>
          <ul className="ml-6 list-disc text-xs">
            {row.fields.map((change) => (
              <li key={change.field}>{change.field}: <span className="font-mono">{formatValue(change.from)}</span> to <span className="font-mono">{formatValue(change.to)}</span></li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/** Whether a relation's rows differ at all, so one that did not change is not listed. */
function hasChanges(changes: VersionChildChanges): boolean {
  return changes.added.length + changes.removed.length + changes.changed.length > 0
}

/**
 * What differs between two versions of a record: the columns that changed, then each included
 * relation's rows added, removed and changed. `from` and `to` name the versions as the server does.
 */
export function VersionComparison({ diff }: { diff: VersionDiff }): React.ReactElement {
  const relations = Object.entries(diff.children).filter(([, changes]) => hasChanges(changes))
  const nothing = diff.fields.length === 0 && relations.length === 0
  return (
    <Card className="overflow-x-auto">
      <div className="px-3 py-2 border-b border-border text-sm font-medium">
        Changes from {String(diff.from)} to {String(diff.to)}
      </div>
      {nothing ? (
        <div className="px-3 py-3 text-sm text-muted-foreground">Nothing differs between these versions.</div>
      ) : (
        <>
          {diff.fields.length > 0 && (
            <Table>
              <thead className="border-b border-border">
                <tr><Th>Field</Th><Th>{String(diff.from)}</Th><Th>{String(diff.to)}</Th></tr>
              </thead>
              <tbody className="divide-y divide-border"><FieldChangeRows changes={diff.fields} /></tbody>
            </Table>
          )}
          {relations.map(([relation, changes]) => <RelationChanges key={relation} relation={relation} changes={changes} />)}
        </>
      )}
    </Card>
  )
}
