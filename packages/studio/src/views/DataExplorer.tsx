import React, { useState, useCallback, useContext, useEffect, useMemo } from "react"
import { useStudioClient } from "../StudioCore.js"
import { useProjectProxy } from "../hooks/useProjectProxy.js"
import { useApiQuery } from "../hooks/useApiQuery.js"
import { EmptyState } from "../components/EmptyState.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { SlidePanel } from "../components/SlidePanel.js"
import { cn } from "../lib/utils.js"
import { contentChanged } from "../lib/content-changes.js"
import { isJsonObject } from "../lib/json.js"
import { Badge, Button, Card, Checkbox, CodeBlock, ConfirmButton, Input, ListButton, Select, Table, Textarea, TextLink, Th, Td, type DestructiveQuestion } from "../components/ui.js"
import { useShowsProjectRows } from "../components/ElevatedModeBanner.js"
import { browseTotal, countModeFor, totalLabel } from "../lib/browse-paging.js"
import { listOrder, tableKeyColumns, withOrder, type ListOrder } from "../lib/list-order.js"
import { modelForTable } from "../lib/model-lookup.js"
import { columnsKey, recordIdOf, whereAnyRecord, whereRecord } from "../lib/record-key.js"
import { AdminConfigContext } from "../hooks/useAdminConfig.js"
import { useListFreshness } from "../hooks/useListFreshness.js"
import { ValueSummary } from "../components/ValueSummary.js"
import { RefreshControls } from "../components/RefreshControls.js"
import type { QueryBuilder } from "@supatype/client"
import type { FieldConfig } from "../config.js"
import { explainRefusal, fieldErrorOf, type Explained, type RefusalInput } from "../lib/database-refusal.js"
import { useRefusal } from "../hooks/useRefusal.js"
import { UuidCell } from "../components/UuidCell.js"
import { useContentWriteOffered } from "../hooks/useContentWriteOffered.js"
import { useCellSave } from "../hooks/useCellSave.js"
import { DraftMarked, DraftSavedNotice, SaveChoiceDialog, type SaveChoice } from "../components/database/SaveChoiceDialog.js"
import { insertRow } from "../lib/data-browser-insert.js"

// ─── Types ────────────────────────────────────────────────────────────────────

interface TableInfo {
  name: string
  schema: string
  row_count: number
  columns: ColumnInfo[]
}

interface ColumnInfo {
  name: string
  type: string
  nullable: boolean
  is_primary: boolean
  is_foreign_key: boolean
  references: string | null
  default_value: string | null
  enum_values: string[] | null
}

interface ColumnFilter {
  column: string
  operator: FilterOperator
  value: string
}

type FilterOperator = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "like" | "ilike" | "is_null" | "is_not_null" | "in"

type SortSpec = ListOrder

interface BulkAction {
  type: "delete"
  ids: string[]
}

const FILTER_OPERATORS: Array<{ value: FilterOperator; label: string }> = [
  { value: "eq", label: "equals" },
  { value: "neq", label: "not equals" },
  { value: "gt", label: "greater than" },
  { value: "gte", label: ">= " },
  { value: "lt", label: "less than" },
  { value: "lte", label: "<=" },
  { value: "like", label: "contains" },
  { value: "ilike", label: "contains (case-insensitive)" },
  { value: "is_null", label: "is null" },
  { value: "is_not_null", label: "is not null" },
  { value: "in", label: "in (comma-separated)" },
]

const PAGE_SIZES = [10, 25, 50, 100]

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isImageUrl(value: unknown): boolean {
  if (typeof value !== "string") return false
  return /\.(jpg|jpeg|png|gif|webp|svg)(\?.*)?$/i.test(value) || value.startsWith("https://i.pravatar.cc")
}

function isJsonValue(value: unknown): boolean {
  return typeof value === "object" && value !== null
}

/** `query` narrowed by the browser's column filters. */
function withFilters<T>(query: QueryBuilder<T>, filters: readonly ColumnFilter[]): QueryBuilder<T> {
  let q = query
  for (const f of filters) {
    switch (f.operator) {
      case "eq": q = q.eq(f.column, f.value); break
      case "neq": q = q.neq(f.column, f.value); break
      case "gt": q = q.gt(f.column, f.value); break
      case "gte": q = q.gte(f.column, f.value); break
      case "lt": q = q.lt(f.column, f.value); break
      case "lte": q = q.lte(f.column, f.value); break
      case "like": q = q.like(f.column, `%${f.value}%`); break
      case "ilike": q = q.ilike(f.column, `%${f.value}%`); break
      case "is_null": q = q.is(f.column, null); break
      case "is_not_null": q = q.not(f.column, "is", null); break
      case "in": q = q.in(f.column, f.value.split(",").map((s) => s.trim())); break
    }
  }
  return q
}

// ─── JSON Tree Component ──────────────────────────────────────────────────────

function JsonTreeNode({ data, depth = 0 }: { data: unknown; depth?: number }): React.ReactElement {
  const [expanded, setExpanded] = useState(depth < 2)

  if (data === null) return <span className="text-zinc-500 italic">null</span>
  if (typeof data === "boolean") return <span className="text-orange-400">{String(data)}</span>
  if (typeof data === "number") return <span className="text-blue-400">{data}</span>
  if (typeof data === "string") return <span className="text-green-400">&quot;{data}&quot;</span>

  if (Array.isArray(data)) {
    if (data.length === 0) return <span className="text-zinc-500">[]</span>
    return (
      <span>
        <TextLink tone="muted" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "[-]" : `[${data.length} items]`}
        </TextLink>
        {expanded ? (
          <div className="ml-4">
            {data.map((item, i) => (
              <div key={i} className="flex gap-1">
                <span className="text-zinc-600">{i}:</span>
                <JsonTreeNode data={item} depth={depth + 1} />
              </div>
            ))}
          </div>
        ) : null}
      </span>
    )
  }

  if (isJsonObject(data)) {
    const entries = Object.entries(data)
    if (entries.length === 0) return <span className="text-zinc-500">{"{}"}</span>
    return (
      <span>
        <TextLink tone="muted" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "{-}" : `{${entries.length} keys}`}
        </TextLink>
        {expanded ? (
          <div className="ml-4">
            {entries.map(([key, val]) => (
              <div key={key} className="flex gap-1">
                <span className="text-purple-400">{key}:</span>
                <JsonTreeNode data={val} depth={depth + 1} />
              </div>
            ))}
          </div>
        ) : null}
      </span>
    )
  }

  return <span>{String(data)}</span>
}

// ─── Column Filter Row ────────────────────────────────────────────────────────

function ColumnFilterRow({
  columns,
  filter,
  onChange,
  onRemove,
}: {
  columns: ColumnInfo[]
  filter: ColumnFilter
  onChange: (f: ColumnFilter) => void
  onRemove: () => void
}): React.ReactElement {
  const needsValue = filter.operator !== "is_null" && filter.operator !== "is_not_null"
  return (
    <div className="flex gap-2 items-center">
      <Select
        className="w-[140px]"
        value={filter.column}
        onChange={(e) => onChange({ ...filter, column: e.target.value })}
      >
        {columns.map((c) => (
          <option key={c.name} value={c.name}>{c.name}</option>
        ))}
      </Select>
      <Select
        className="w-[170px]"
        value={filter.operator}
        onChange={(e) => {
          const picked = FILTER_OPERATORS.find((op) => op.value === e.target.value)
          if (picked) onChange({ ...filter, operator: picked.value })
        }}
      >
        {FILTER_OPERATORS.map((op) => (
          <option key={op.value} value={op.value}>{op.label}</option>
        ))}
      </Select>
      {needsValue ? (
        <Input
          className="w-[180px]"
          placeholder="Value..."
          value={filter.value}
          onChange={(e) => onChange({ ...filter, value: e.target.value })}
        />
      ) : null}
      <Button size="xs" onClick={onRemove}>Remove</Button>
    </div>
  )
}

/** A typed value as its column takes it: JSON parsed for a JSON column, `NULL` as null. */
function typedValue(col: ColumnInfo, text: string): unknown {
  if (text === "NULL") return null
  if (col.type !== "jsonb" && col.type !== "json") return text
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** A value as its cell editor starts with it: JSON as JSON text, so it saves back as it was. */
function editText(value: unknown): string {
  return isJsonValue(value) ? JSON.stringify(value) : String(value ?? "")
}

/**
 * The row an insert sends: only the fields something was typed in. An untouched field is left out,
 * so the column's default applies, or null where it has none. It sent "" for every untouched field,
 * which a timestamp with a default refused (400) and which overrode a nullable column's default
 * with null. Typing `NULL` sends null, as in the table's cell editor.
 */
function insertValues(columns: readonly ColumnInfo[], values: Record<string, string>): Record<string, unknown> {
  const record: Record<string, unknown> = {}
  for (const col of columns) {
    const text = values[col.name] ?? ""
    if (text !== "") record[col.name] = typedValue(col, text)
  }
  return record
}

/** A table's columns as the fields a refusal is placed on, each labelled by its own name. */
function columnFields(columns: readonly ColumnInfo[]): FieldConfig[] {
  return columns.map((c) => ({ name: c.name, label: c.name, widget: "text", required: !c.nullable, localized: false }))
}

// ─── New Record Form ──────────────────────────────────────────────────────────

/** What the new record form does with what was typed. */
interface NewRecordActions {
  /**
   * Insert the row, saved as `choice` on a model with drafts: null when it went in, or the
   * refusal, placed under its column when it names one.
   */
  save: (record: Record<string, unknown>, choice: SaveChoice | undefined) => Promise<Explained | null>
  cancel: () => void
}

function NewRecordForm({
  table,
  drafts,
  actions,
}: {
  table: TableInfo
  /** The table's model keeps drafts, so Insert Row asks whether to publish the new record. */
  drafts: boolean
  actions: NewRecordActions
}): React.ReactElement {
  const { save: onSave, cancel: onCancel } = actions
  const editableColumns = table.columns.filter((c) => !c.default_value || !c.is_primary)
  const [values, setValues] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {}
    for (const col of editableColumns) {
      initial[col.name] = ""
    }
    return initial
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  // The checked row, held while a drafts model asks how to save it.
  const [choosing, setChoosing] = useState<Record<string, unknown> | null>(null)

  const submit = async (record: Record<string, unknown>, choice?: SaveChoice) => {
    setChoosing(null)
    setErrors(fieldErrorOf(await onSave(record, choice)))
  }

  const handleSave = async () => {
    const newErrors: Record<string, string> = {}
    for (const col of editableColumns) {
      if (!col.nullable && !col.default_value && !values[col.name]?.trim()) {
        newErrors[col.name] = "Required"
      }
    }
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors)
      return
    }
    const record = insertValues(editableColumns, values)
    if (drafts) setChoosing(record)
    else await submit(record)
  }
  const answer = (choice: SaveChoice | null): void => {
    if (choice === null) setChoosing(null)
    else if (choosing !== null) void submit(choosing, choice)
  }

  return (
    <Card className="p-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className="m-0">Insert new row into {table.name}</h3>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
      <div className="grid grid-cols-1 gap-3 max-w-[600px]">
        {editableColumns.map((col) => (
          <div key={col.name}>
            <label className="flex items-center gap-2 text-[0.8rem] text-muted-foreground mb-1">
              {col.name}
              <code className="text-[0.65rem] text-zinc-600">{col.type}</code>
              {!col.nullable && !col.default_value ? <span className="text-red-400">*</span> : null}
            </label>
            {col.enum_values ? (
              <Select
                className="w-full"
                value={values[col.name] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [col.name]: e.target.value }))}
              >
                <option value="">-- select --</option>
                {col.enum_values.map((v) => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </Select>
            ) : col.type === "boolean" ? (
              <Select
                className="w-full"
                value={values[col.name] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [col.name]: e.target.value }))}
              >
                <option value="">-- select --</option>
                <option value="true">true</option>
                <option value="false">false</option>
              </Select>
            ) : col.type === "jsonb" || col.type === "json" ? (
              <Textarea
                aria-label={col.name}
                className="min-h-[80px] resize-y"
                placeholder="{}"
                value={values[col.name] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [col.name]: e.target.value }))}
              />
            ) : (
              <Input
                value={values[col.name] ?? ""}
                onChange={(e) => setValues((prev) => ({ ...prev, [col.name]: e.target.value }))}
                placeholder={col.default_value ? `Default: ${col.default_value}` : undefined}
              />
            )}
            {errors[col.name] ? (
              <span className="text-red-400 text-xs">{errors[col.name]}</span>
            ) : null}
          </div>
        ))}
      </div>
      <div className="mt-4">
        <Button variant="primary" onClick={() => { void handleSave() }}>Insert Row</Button>
      </div>
      {choosing !== null ? <SaveChoiceDialog subject={{ kind: "record", table: table.name }} answer={answer} /> : null}
    </Card>
  )
}

// ─── Delete Confirmation Dialog ───────────────────────────────────────────────

function DeleteConfirmation({
  count,
  onConfirm,
  onCancel,
}: {
  count: number
  onConfirm: () => void
  onCancel: () => void
}): React.ReactElement {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <Card className="p-6 max-w-[400px]">
        <h3 className="text-red-400 m-0 mb-2">Confirm Delete</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Are you sure you want to delete {count} {count === 1 ? "record" : "records"}?
          This action cannot be undone.
        </p>
        <div className="flex gap-2 justify-end">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="destructive" onClick={onConfirm}>Delete {count} {count === 1 ? "record" : "records"}</Button>
        </div>
      </Card>
    </div>
  )
}

/** A row's Del asks first: the delete goes straight to the table, with no draft to restore. */
function deleteRowQuestion(table: string): DestructiveQuestion {
  return {
    title: `Delete this record from ${table}?`,
    detail: <p>The row is deleted from the table for good. This cannot be undone.</p>,
    answer: "Delete record",
  }
}

// ─── Cell Renderer ────────────────────────────────────────────────────────────

function CellValue({
  value,
  column,
  field,
  onRelationClick,
}: {
  value: unknown
  column: ColumnInfo
  /** The model's field for this column, when a model describes the table. */
  field: FieldConfig | undefined
  onRelationClick?: (table: string, id: string) => void
}): React.ReactElement {
  if (value === null || value === undefined) {
    return <span className="text-zinc-600 italic">NULL</span>
  }

  // Image thumbnail
  if (isImageUrl(value)) {
    return (
      <div className="flex items-center gap-2">
        <img
          src={String(value)}
          alt=""
          className="w-8 h-8 rounded object-cover border border-border"
          loading="lazy"
        />
        <span className="text-[0.75rem] text-muted-foreground truncate max-w-[120px]">{String(value)}</span>
      </div>
    )
  }

  if (column.is_foreign_key && column.references && typeof value === "string") {
    return <RelationCell id={value} references={column.references} onRelationClick={onRelationClick} />
  }
  return <PlainCell value={value} column={column} field={field} />
}

/** A foreign key: a link to the row it names in the table it references. */
function RelationCell({ id, references, onRelationClick }: {
  id: string
  references: string
  onRelationClick: ((table: string, id: string) => void) | undefined
}): React.ReactElement {
  const refTable = references.split(".")[0] ?? references
  const link = { title: `View in ${refTable}`, open: () => onRelationClick?.(refTable, id) }
  return <span className="text-[0.8rem]"><UuidCell value={id} link={link} /></span>
}

/** Badge colours for the publishing states an enum column commonly holds; any other value is blue. */
const ENUM_VARIANTS: Record<string, "green" | "yellow" | "red"> = { draft: "yellow", published: "green", archived: "red" }

/** A value that is neither an image nor a foreign key, as its column's type reads. */
function PlainCell({ value, column, field }: { value: unknown; column: ColumnInfo; field: FieldConfig | undefined }): React.ReactElement {
  if (column.enum_values) return <Badge variant={ENUM_VARIANTS[String(value)] ?? "blue"}>{String(value)}</Badge>
  if (isJsonValue(value)) {
    const raw = (
      <div className="font-mono text-[0.7rem]">
        <JsonTreeNode data={value} />
      </div>
    )
    return <ValueSummary value={value} {...(field !== undefined && { field })} raw={raw} />
  }
  if (column.type === "timestamptz" || column.type === "timestamp") {
    return <span className="text-[0.8rem] text-muted-foreground">{new Date(String(value)).toLocaleString()}</span>
  }
  return <span className="text-[0.8rem]"><UuidCell value={String(value)} /></span>
}

// ─── Main Component ───────────────────────────────────────────────────────────

export function DataExplorer({ initialTable }: { initialTable?: string }): React.ReactElement {
  // Rows here are read with the service role, so the elevated-access notice applies
  // to this view. See `useShowsProjectRows`.
  useShowsProjectRows()

  const client = useStudioClient()
  const proxy = useProjectProxy()
  // A viewer reads rows: no insert, inline edit or delete is offered.
  const canWrite = useContentWriteOffered()

  const { data: tables, loading: tablesLoading, error: tablesError, refetch: refetchTables } = useApiQuery(
    () => proxy.introspect(),
    [proxy],
  )

  // Table list state
  const [tableSearch, setTableSearch] = useState("")
  const [selectedTable, setSelectedTable] = useState<string>(initialTable ?? "")
  // One question for every row's Del: it names the table, not the row.
  const deleteRowAsk = useMemo(() => deleteRowQuestion(selectedTable), [selectedTable])

  // Row data state
  const [rows, setRows] = useState<Record<string, unknown>[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(false)
  // A read's failure, or a write's refusal in plain words with the server's text as details.
  const rowsProblem = useRefusal()
  const { error: rowsError, setError: setRowsError } = rowsProblem

  // Pagination
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)

  // Sorting (supports multi-column via shift-click)
  const [sorts, setSorts] = useState<SortSpec[]>([])

  // Filtering
  const [filters, setFilters] = useState<ColumnFilter[]>([])
  const [showFilters, setShowFilters] = useState(false)

  // Inline editing
  const [editingCell, setEditingCell] = useState<{ rowIdx: number; col: string } | null>(null)
  const [editValue, setEditValue] = useState("")

  // View mode
  const [viewMode, setViewMode] = useState<"table" | "json">("table")

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)

  // New record form
  const [showNewRecord, setShowNewRecord] = useState(false)

  // Record inspector
  const [inspectedRow, setInspectedRow] = useState<Record<string, unknown> | null>(null)

  // Auto-select first table when tables load (skip if a specific table was requested)
  useEffect(() => {
    if (tables && tables.length > 0 && !selectedTable && !initialTable) {
      setSelectedTable(tables[0]!.name)
    }
  }, [tables, selectedTable, initialTable])

  // Current table info
  const currentTable = useMemo(() => (tables ?? []).find((t) => t.name === selectedTable), [tables, selectedTable])
  const columns = currentTable?.columns ?? []

  /** Report a refused write in plain words, placed on the column it names; the explanation, for a form. */
  const refuse = (error: RefusalInput, values: Record<string, unknown>, lead?: string): Explained => {
    const explained = explainRefusal(error, columnFields(columns), values)
    setRowsError(lead === undefined ? explained.banner : `${lead} ${explained.banner}`)
    rowsProblem.setDetails(explained.details)
    return explained
  }

  // Filtered tables
  const filteredTables = tableSearch
    ? (tables ?? []).filter((t) => t.name.toLowerCase().includes(tableSearch.toLowerCase()))
    : (tables ?? [])

  // Every primary key column: a row is named by all of them, not by the first.
  const rowKey = columnsKey(columns)

  // Fetch rows from server with sorting, filtering, and pagination. The count comes back with the
  // page, exact or estimated by the table's size: see `browse-paging.ts`.
  const countMode = countModeFor(currentTable?.row_count ?? -1)
  // The model this table belongs to, for the order its list starts in. None for a table no model
  // describes, which starts in key order.
  const tableModel = modelForTable(useContext(AdminConfigContext)?.models ?? [], selectedTable)
  const defaultSort = tableModel?.defaultSort
  const fieldsByName = useMemo(() => new Map((tableModel?.fields ?? []).map((f) => [f.name, f])), [tableModel])
  // Joined, so the table list reloading after a write does not count as a new key and refetch.
  const keyNames = tableKeyColumns(currentTable?.columns ?? []).join(",")
  const tableKnown = currentTable !== undefined
  const fetchRows = useCallback(async () => {
    // Not before the table's columns are known: the order ends on its key, which they name.
    if (!selectedTable || !tableKnown) return
    setLoading(true)
    setRowsError(null)
    try {
      const from = page * pageSize
      let query = withFilters(client.from(selectedTable).select("*", { count: countMode }), filters)
      query = withOrder(query, listOrder(sorts, defaultSort, keyNames.split(",")))
      const { data, error, count } = await query.range(from, from + pageSize - 1)
      if (error) {
        setRowsError(error.message)
        return
      }
      // The client types the body as rows without checking it; a proxy error page or an object
      // here used to crash the table on `rows.map`.
      const body: unknown = data ?? []
      if (!Array.isArray(body) || !body.every(isJsonObject)) {
        setRowsError("The server did not answer with a list of rows.")
        return
      }
      setRows(body)
      setTotalCount(browseTotal({ count, mode: countMode, from, rows: body.length }, pageSize))
    } catch (err) {
      setRowsError(err instanceof Error ? err.message : "Failed to fetch rows")
    } finally {
      setLoading(false)
    }
  }, [client, selectedTable, tableKnown, page, pageSize, sorts, filters, countMode, defaultSort, keyNames])

  // A closure over `freshness`, declared below because its pause waits on this save's question.
  const refreshRows = (): void => { freshness.refresh() }
  // What the last write saved as a draft did, said above the table; cleared on a publish or table switch.
  const [draftNotice, setDraftNotice] = useState<string | null>(null)
  useEffect(() => { setDraftNotice(null) }, [selectedTable])
  const cellSave = useCellSave({
    client, table: selectedTable, model: tableModel, rowKey, refuse, setRows, refresh: refreshRows, noteDraft: setDraftNotice,
  })

  // Held while a cell is being edited, its save asked about, or a row typed in: a refetch would
  // replace the rows under it.
  const freshness = useListFreshness(fetchRows, {
    viewKey: `data.${selectedTable}`,
    paused: editingCell !== null || cellSave.pending !== null || showNewRecord,
  })

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))

  // Sort handler: shift-click for multi-column
  const handleSort = useCallback((col: string, shiftKey: boolean) => {
    setSorts((prev) => {
      const existing = prev.findIndex((s) => s.column === col)
      if (existing >= 0) {
        // Toggle direction or remove
        const current = prev[existing]!
        if (!current.ascending) {
          // Remove this sort
          return [...prev.slice(0, existing), ...prev.slice(existing + 1)]
        }
        return [...prev.slice(0, existing), { column: col, ascending: false }, ...prev.slice(existing + 1)]
      }
      if (shiftKey) {
        return [...prev, { column: col, ascending: true }]
      }
      return [{ column: col, ascending: true }]
    })
    setPage(0)
  }, [])

  // Cell editing
  const handleCellEdit = (rowIdx: number, col: string) => {
    const row = rows[rowIdx]
    if (!row || !canWrite) return
    setEditingCell({ rowIdx, col })
    setEditValue(editText(row[col]))
  }

  // Closes the editor first: on a drafts model the save waits on the question it asks.
  const handleCellSave = async () => {
    if (!editingCell) return
    const row = rows[editingCell.rowIdx]
    const column = columns.find((c) => c.name === editingCell.col)
    setEditingCell(null)
    if (!row || !column) return
    await cellSave.save({ rowId: recordIdOf(rowKey, row), column: column.name, value: typedValue(column, editValue) })
  }

  // Bulk selection
  const toggleSelectAll = () => {
    if (selectedIds.size === rows.length) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(rows.map((r) => recordIdOf(rowKey, r))))
    }
  }

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const handleBulkDelete = async () => {
    const ids = Array.from(selectedIds)
    const { error } = await whereAnyRecord(client.from(selectedTable).delete(), rowKey, ids)
    if (error) {
      refuse(error, {})
    } else {
      setSelectedIds(new Set())
      contentChanged()
      freshness.refresh()
      refetchTables()
    }
    setShowDeleteConfirm(false)
  }

  // Single row delete
  const handleDeleteRow = async (id: string) => {
    const { error } = await whereRecord(client.from(selectedTable).delete(), rowKey, id)
    if (error) {
      refuse(error, {})
    } else {
      contentChanged()
      freshness.refresh()
      refetchTables()
    }
  }

  // New record
  // A record created but not published still closes the form: sending it again would make a second.
  const handleNewRecord = async (record: Record<string, unknown>, choice: SaveChoice | undefined): Promise<Explained | null> => {
    const outcome = await insertRow(client, { table: selectedTable, model: tableModel }, record, choice)
    const refused = outcome.error === null ? null : refuse(outcome.error, record, outcome.lead)
    if (!outcome.created) return refused
    setShowNewRecord(false)
    if (outcome.drafted && outcome.error === null) {
      setDraftNotice("The new record is saved as a draft. It is not live until it is published.")
    }
    freshness.refresh()
    refetchTables()
    return null
  }

  // Relation navigation
  const handleRelationClick = (table: string, id: string) => {
    setSelectedTable(table)
    setPage(0)
    setFilters([{ column: "id", operator: "eq", value: id }])
    setShowFilters(true)
  }

  // Table selection handler
  const handleSelectTable = (tableName: string) => {
    setSelectedTable(tableName)
    setPage(0)
    // Cleared so the spinner shows: the old table's rows under the new table's columns would not.
    setRows([])
    setSorts([])
    setFilters([])
    setSelectedIds(new Set())
    setInspectedRow(null)
    setEditingCell(null)
    setShowNewRecord(false)
  }

  // Sort indicator: the columns the rows are in order of, whether the user chose them or the model did.
  const shownSorts = sorts.length > 0 || defaultSort === undefined ? sorts : [defaultSort]
  const getSortIndicator = (col: string): string => {
    const sort = shownSorts.find((s) => s.column === col)
    if (!sort) return ""
    const idx = shownSorts.indexOf(sort)
    const arrow = sort.ascending ? "\u2191" : "\u2193"
    return shownSorts.length > 1 ? `${arrow}${idx + 1}` : arrow
  }

  if (tablesLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-primary border-t-transparent" />
      </div>
    )
  }

  if (tablesError) {
    return (
      <div className="p-4">
        <ErrorBanner message={tablesError} onRetry={refetchTables} />
      </div>
    )
  }

  if (!tables || tables.length === 0) {
    return (
      <EmptyState
        title="No tables found"
        description="This project doesn't have any tables yet. Create a table in your database to get started."
      />
    )
  }

  return (
    <div className="flex gap-4 h-full max-md:flex-col">
      {/* Table selector sidebar, hidden when a specific table is already in the path */}
      {!initialTable && (
        <div className="w-full flex-shrink-0 md:w-[220px]">
          <Input
            placeholder="Search tables..."
            value={tableSearch}
            onChange={(e) => setTableSearch(e.target.value)}
            className="mb-2"
          />
          <Card className="p-1.5 flex flex-col gap-0.5 max-h-48 md:max-h-[calc(100vh-200px)] overflow-y-auto">
            {filteredTables.map((t) => (
              <ListButton key={t.name} selected={t.name === selectedTable} onClick={() => handleSelectTable(t.name)}>
                <span className="truncate">{t.name}</span>
                <span className="ml-auto text-zinc-600 text-[0.7rem] flex-shrink-0">{t.row_count}</span>
              </ListButton>
            ))}
          </Card>
        </div>
      )}

      {/* Main data area */}
      <div className="flex-1 min-w-0">
        {/* Toolbar */}
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <Button
            variant={viewMode === "table" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setViewMode("table")}
          >
            Table
          </Button>
          <Button
            variant={viewMode === "json" ? "primary" : "secondary"}
            size="sm"
            onClick={() => setViewMode("json")}
          >
            JSON
          </Button>

          <div className="flex-1" />

          <RefreshControls freshness={freshness} busy={loading} />

          <Button
            size="sm"
            onClick={() => setShowFilters(!showFilters)}
          >
            Filters {filters.length > 0 ? `(${filters.length})` : ""}
          </Button>

          {canWrite && selectedIds.size > 0 ? (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setShowDeleteConfirm(true)}
            >
              Delete {selectedIds.size} selected
            </Button>
          ) : null}

          {canWrite ? (
            <Button variant="primary" size="sm" onClick={() => setShowNewRecord(true)}>
              + Insert Row
            </Button>
          ) : null}

          <Select
            className="w-[80px]"
            value={pageSize}
            onChange={(e) => { setPageSize(Number(e.target.value)); setPage(0) }}
          >
            {PAGE_SIZES.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        </div>

        {/* Column filters */}
        {showFilters ? (
          <Card className="p-3 mb-3">
            <div className="flex justify-between items-center mb-2">
              <span className="text-xs text-muted-foreground uppercase font-medium">Column Filters</span>
              <Button
                size="xs"
                onClick={() => {
                  if (columns.length > 0) {
                    setFilters((prev) => [...prev, { column: columns[0]!.name, operator: "eq", value: "" }])
                  }
                }}
              >
                + Add Filter
              </Button>
            </div>
            {filters.length === 0 ? (
              <p className="text-xs text-zinc-600">No filters applied. Click + Add Filter to start.</p>
            ) : (
              <div className="flex flex-col gap-2">
                {filters.map((f, i) => (
                  <ColumnFilterRow
                    key={i}
                    columns={columns}
                    filter={f}
                    onChange={(updated) => setFilters((prev) => prev.map((pf, pi) => pi === i ? updated : pf))}
                    onRemove={() => setFilters((prev) => prev.filter((_, pi) => pi !== i))}
                  />
                ))}
              </div>
            )}
          </Card>
        ) : null}

        {/* New record form */}
        {showNewRecord && currentTable ? (
          <div className="mb-4">
            <NewRecordForm
              table={currentTable}
              drafts={tableModel?.versions?.drafts === true}
              actions={{ save: handleNewRecord, cancel: () => setShowNewRecord(false) }}
            />
          </div>
        ) : null}

        {/* Row-level errors */}
        {rowsError ? (
          <div className="mb-3">
            <ErrorBanner message={rowsError} details={rowsProblem.details} onRetry={freshness.refresh} />
          </div>
        ) : null}

        {draftNotice !== null ? <DraftSavedNotice message={draftNotice} onDismiss={() => setDraftNotice(null)} /> : null}
        {cellSave.pending !== null ? (
          <SaveChoiceDialog subject={{ kind: "cell", column: cellSave.pending.column }} answer={cellSave.answer} />
        ) : null}

        {/* Data display. The spinner only while there is nothing to show: a refresh keeps the rows
            on screen until the new ones arrive, rather than blanking the table every few seconds. */}
        {loading && rows.length === 0 ? (
          <div className="flex items-center justify-center py-8">
            <div className="animate-spin rounded-full h-6 w-6 border-2 border-primary border-t-transparent" />
          </div>
        ) : viewMode === "table" ? (
          <Card className="overflow-auto">
            <Table>
              <thead>
                <tr className="border-b border-border">
                  <Th className="w-8">
                    <Checkbox
                      label={<span className="sr-only">Select all rows</span>}
                      checked={selectedIds.size === rows.length && rows.length > 0}
                      onChange={toggleSelectAll}
                    />
                  </Th>
                  {columns.map((col) => (
                    <Th
                      key={col.name}
                      onClick={(e) => handleSort(col.name, e.shiftKey)}
                      className="cursor-pointer select-none whitespace-nowrap"
                    >
                      <span className="flex items-center gap-1">
                        {col.name}
                        <code className="text-[0.6rem] text-zinc-600 font-normal">{col.type}</code>
                        {col.is_primary ? <Badge variant="indigo" className="text-[0.5rem] px-1 py-0">PK</Badge> : null}
                        {col.is_foreign_key ? <Badge variant="blue" className="text-[0.5rem] px-1 py-0">FK</Badge> : null}
                        <span className="text-primary text-[0.7rem]">{getSortIndicator(col.name)}</span>
                      </span>
                    </Th>
                  ))}
                  <Th className="w-16" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, rowIdx) => {
                  const rowId = recordIdOf(rowKey, row)
                  return (
                    <tr
                      key={rowId}
                      className={cn(
                        "border-b border-border hover:bg-accent/50",
                        selectedIds.has(rowId) && "bg-primary/5"
                      )}
                    >
                      <Td>
                        <Checkbox
                          label={<span className="sr-only">Select row</span>}
                          checked={selectedIds.has(rowId)}
                          onChange={() => toggleSelectRow(rowId)}
                        />
                      </Td>
                      {columns.map((col) => (
                        <Td
                          key={col.name}
                          onDoubleClick={() => handleCellEdit(rowIdx, col.name)}
                          className="cursor-pointer max-w-[300px]"
                        >
                          {editingCell?.rowIdx === rowIdx && editingCell.col === col.name ? (
                            col.enum_values ? (
                              <Select
                                className="w-full text-xs"
                                value={editValue}
                                onChange={(e) => { setEditValue(e.target.value); }}
                                onBlur={handleCellSave}
                                autoFocus
                              >
                                {col.enum_values.map((v) => (
                                  <option key={v} value={v}>{v}</option>
                                ))}
                              </Select>
                            ) : (
                              <Input
                                className="w-full px-1.5 py-0.5 text-xs"
                                value={editValue}
                                onChange={(e) => setEditValue(e.target.value)}
                                onBlur={handleCellSave}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleCellSave()
                                  if (e.key === "Escape") setEditingCell(null)
                                }}
                                autoFocus
                              />
                            )
                          ) : (
                            <DraftMarked pending={cellSave.hasDraft(rowId, col.name)}>
                              <CellValue
                                value={row[col.name]}
                                column={col}
                                field={fieldsByName.get(col.name)}
                                onRelationClick={handleRelationClick}
                              />
                            </DraftMarked>
                          )}
                        </Td>
                      ))}
                      <Td>
                        <div className="flex gap-1">
                          <Button
                            size="xs"
                            onClick={() => setInspectedRow(row)}
                            title="Inspect record"
                          >
                            View
                          </Button>
                          {canWrite ? (
                            <ConfirmButton
                              size="xs"
                              variant="destructive"
                              ask={deleteRowAsk}
                              act={() => { void handleDeleteRow(rowId) }}
                              title="Delete record"
                            >
                              Del
                            </ConfirmButton>
                          ) : null}
                        </div>
                      </Td>
                    </tr>
                  )
                })}
                {rows.length === 0 ? (
                  <tr>
                    <Td colSpan={columns.length + 2} className="text-center py-8 text-muted-foreground">
                      No records found
                    </Td>
                  </tr>
                ) : null}
              </tbody>
            </Table>
          </Card>
        ) : (
          <CodeBlock>{JSON.stringify(rows, null, 2)}</CodeBlock>
        )}

        {/* Pagination */}
        <div className="flex items-center gap-3 mt-3">
          <Button size="sm" onClick={() => setPage(0)} disabled={page === 0}>First</Button>
          <Button size="sm" onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0}>Prev</Button>
          <span className="text-[0.8rem] text-muted-foreground">
            Page {page + 1} of {totalPages} ({totalLabel(totalCount, countMode)})
          </span>
          <Button size="sm" onClick={() => setPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1}>Next</Button>
          <Button size="sm" onClick={() => setPage(totalPages - 1)} disabled={page >= totalPages - 1}>Last</Button>
        </div>

        <SlidePanel
          open={inspectedRow !== null}
          onClose={() => setInspectedRow(null)}
          title="Record Inspector"
          subtitle={selectedTable ?? undefined}
          width="max-w-[500px]"
        >
          {inspectedRow && (
            <div className="font-mono text-sm">
              <JsonTreeNode data={inspectedRow} />
            </div>
          )}
        </SlidePanel>
      </div>

      {/* Delete confirmation modal */}
      {showDeleteConfirm ? (
        <DeleteConfirmation
          count={selectedIds.size}
          onConfirm={handleBulkDelete}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      ) : null}
    </div>
  )
}
