import React, { useState, useEffect, useCallback } from "react"
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid } from "recharts"
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "../components/ui/chart.js"
import { useAdminClient } from "../hooks/useAdminClient.js"
import { useAdminConfig } from "../hooks/useAdminConfig.js"
import { useDashboardViews } from "../hooks/useDashboardViews.js"
import type { SupatypeClient } from "@supatype/client"
import type { DashboardBlock, ModelConfig } from "../config.js"
import { DASHBOARD_VIEW_LIMITS } from "../config.js"
import { JumpToSearch } from "../components/JumpToSearch.js"
import { studioRestHeaders } from "../lib/studio-auth-headers.js"
import { type Guard, isArrayOf, isJsonObject, isNumber, isShape, isString, isUnknown, readJson } from "../lib/json.js"
import { useLocale } from "../hooks/useLocale.js"
import { recordLabel } from "../lib/localized-field.js"
import { modelForTable } from "../lib/model-lookup.js"
import { keyLabel, keySelect, recordHref, recordIdOf } from "../lib/record-key.js"
import { useShowsProjectRows } from "../components/ElevatedModeBanner.js"
import { Button, ButtonLink, ConfirmButton, IconButton, Input, Select, Skeleton, TextLink } from "../components/ui.js"
import { authUserListPath, userListTotal } from "../lib/auth-user-search.js"
import { firstModelWithCreatedAt, hasCreatedAt } from "../lib/model-created-at.js"
import { useSizeReadout, type SizeFigure } from "../lib/size-source.js"
import { RoleGate } from "../components/RoleGate.js"
import { useContentWriteOffered } from "../hooks/useContentWriteOffered.js"
import { NoModelsState } from "../components/NoModelsPlaceholder.js"
import { TopicsHealthCard } from "./topics/HealthCard.js"
import { QueuesCard } from "./queues/DashboardCard.js"

// ─── Response bodies ──────────────────────────────────────────────────────────

/** The auth admin user list; only its length is read, the count comes from X-Total-Count. */
const isUserListBody = isShape({ users: isArrayOf(isUnknown) })

// ─── Dashboard ────────────────────────────────────────────────────────────────

/**
 * The Dashboard route. A project with no models has no counts, users, storage, sign-ups or quick
 * actions to show, so it gets the host's zero-model guide (or Studio's push fallback) instead of a
 * grid of empty cards and failing reads. The content is a separate component so its hooks mount
 * and unmount cleanly when the first push fills the config.
 */
export function Dashboard(): React.ReactElement {
  const config = useAdminConfig()
  if (config.models.length === 0) return <NoModelsState surface="dashboard" />
  return <DashboardContent />
}

function DashboardContent(): React.ReactElement {
  // Rows here are read with the service role, so the elevated-access notice applies
  // to this view. See `useShowsProjectRows`.
  useShowsProjectRows()

  const config = useAdminConfig()
  const canWrite = useContentWriteOffered()
  const client = useAdminClient()
  const tier = config.tier ?? "free"

  const { views, activeView, loading, canSaveMore, setActiveView, saveView, updateView, setDefaultView, deleteView } =
    useDashboardViews(client, tier)

  const [editMode, setEditMode] = useState(false)
  const [draftLayout, setDraftLayout] = useState<DashboardBlock[]>([])
  const [savePrompt, setSavePrompt] = useState(false)
  const [saveName, setSaveName] = useState("")

  // When active view changes (or first load with no saved views), sync draft layout
  useEffect(() => {
    if (activeView) {
      setDraftLayout(normalizeLayout(activeView.layout, config.models))
    } else if (!loading) {
      setDraftLayout(generateDefaultBlocks(config.models))
    }
  }, [activeView, loading, config.models])

  const toggleBlock = useCallback((id: string) => {
    setDraftLayout((prev) => prev.map((b) => b.id === id ? { ...b, visible: !b.visible } : b))
  }, [])

  const handleSave = useCallback(async () => {
    if (!saveName.trim()) return
    if (activeView) {
      await updateView(activeView.id, draftLayout)
    } else {
      await saveView(saveName.trim(), draftLayout)
    }
    setSavePrompt(false)
    setSaveName("")
    setEditMode(false)
  }, [activeView, draftLayout, saveName, saveView, updateView])

  const handleSaveAs = useCallback(async () => {
    if (!saveName.trim()) return
    await saveView(saveName.trim(), draftLayout)
    setSavePrompt(false)
    setSaveName("")
    setEditMode(false)
  }, [draftLayout, saveName, saveView])

  const safeDraftLayout = normalizeLayout(draftLayout, config.models)
  const visibleBlocks = editMode ? safeDraftLayout : safeDraftLayout.filter((b) => b.visible)
  // A viewer with no globals has nothing to put in Quick Actions; an empty card is just noise.
  const hasQuickActions = config.globals.length > 0 || (canWrite && config.models.length > 0)
  const blocks = visibleBlocks.filter((b) => b.type !== "quick-actions" || hasQuickActions)
  const limit = DASHBOARD_VIEW_LIMITS[tier]
  const limitLabel = limit === -1 ? "Unlimited" : String(limit)

  return (
    <div className="space-y-4">
      {/* Jump-to search */}
      <JumpToSearch />

      {/* Toolbar */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          {views.length > 0 && (
            <Select
              aria-label="Dashboard view"
              value={activeView?.id ?? ""}
              onChange={(e) => {
                const v = views.find((x) => x.id === e.target.value)
                if (v) setActiveView(v)
              }}
            >
              {views.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}{v.is_default ? " (default)" : ""}
                </option>
              ))}
            </Select>
          )}
          {activeView && !activeView.is_default && (
            <Button size="xs" variant="ghost" onClick={() => void setDefaultView(activeView.id)}>
              Set as default
            </Button>
          )}
          {activeView && views.length > 1 && (
            <ConfirmButton
              size="xs"
              variant="ghost"
              className="hover:text-destructive-text"
              ask={{ title: `Delete the ${activeView.name} view?`, detail: <p>The saved layout is deleted. This cannot be undone.</p>, answer: "Delete view" }}
              act={() => void deleteView(activeView.id)}
            >
              Delete
            </ConfirmButton>
          )}
        </div>

        <div className="flex items-center gap-2">
          {editMode && (
            <>
              {savePrompt ? (
                <div className="flex items-center gap-2">
                  <Input
                    autoFocus
                    aria-label="View name"
                    className="w-44"
                    placeholder="View name…"
                    value={saveName}
                    onChange={(e) => setSaveName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") void handleSave() }}
                  />
                  <Button variant="primary" onClick={() => void handleSave()}>
                    Save
                  </Button>
                  {activeView && canSaveMore && (
                    <Button onClick={() => void handleSaveAs()}>
                      Save as new
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => { setSavePrompt(false); setSaveName("") }}>
                    Cancel
                  </Button>
                </div>
              ) : (
                <>
                  <Button variant="primary" onClick={() => { setSaveName(activeView?.name ?? ""); setSavePrompt(true) }}>
                    {activeView ? "Save changes" : "Save view"}
                  </Button>
                  {!canSaveMore && !activeView && (
                    <span className="text-xs text-muted-foreground">
                      {limitLabel} view limit reached, upgrade to save more
                    </span>
                  )}
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDraftLayout(activeView?.layout ?? generateDefaultBlocks(config.models))
                      setEditMode(false)
                    }}
                  >
                    Cancel
                  </Button>
                </>
              )}
            </>
          )}
          {!editMode && (
            <Button onClick={() => setEditMode(true)}>
              Edit dashboard
            </Button>
          )}
        </div>
      </div>

      {/* Edit mode hint */}
      {editMode && (
        <p className="text-xs text-muted-foreground">
          Click the eye icon to show or hide blocks. Changes are not saved until you click "Save view".
        </p>
      )}

      {/* Block grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-24 rounded-lg border border-border bg-card" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {blocks.map((block, index) => (
            <DashboardBlockCard
              key={`${block.id}-${index}`}
              block={block}
              editMode={editMode}
              onToggle={toggleBlock}
            />
          ))}
          <TopicsHealthCard />
          <QueuesCard />
        </div>
      )}
    </div>
  )
}

// ─── Block card ───────────────────────────────────────────────────────────────

function DashboardBlockCard({
  block,
  editMode,
  onToggle,
}: {
  block: DashboardBlock
  editMode: boolean
  onToggle(id: string): void
}): React.ReactElement {
  const hidden = !block.visible

  return (
    <div className={`relative rounded-lg border bg-card transition-opacity ${hidden ? "opacity-40 border-dashed border-border" : "border-border"}`}>
      {editMode && (
        <IconButton label={hidden ? "Show block" : "Hide block"} className="absolute top-2 right-2 z-10" onClick={() => onToggle(block.id)}>
          {hidden ? <EyeOffIcon /> : <EyeIcon />}
        </IconButton>
      )}
      <div className={editMode ? "pr-8" : ""}>
        <BlockContent block={block} />
      </div>
    </div>
  )
}

function BlockContent({ block }: { block: DashboardBlock }): React.ReactElement {
  switch (block.type) {
    case "stats":          return <StatsBlock block={block} />
    case "recent":         return <RecentBlock block={block} />
    case "auth":           return <RoleGate needs="manageUsers" activity="see the project's users"><AuthBlock /></RoleGate>
    case "storage":        return <StorageBlock />
    case "quick-actions":  return <QuickActionsBlock />
    case "signups-chart":  return <SignupsChartBlock />
    case "db-size":        return <DbSizeBlock />
    case "content-chart":  return <ContentChartBlock block={block} />
    default:
      return (
        <div className="p-5">
          <h3 className="text-sm font-semibold text-foreground mb-3">{block.title}</h3>
          <p className="text-sm text-muted-foreground">Coming soon</p>
        </div>
      )
  }
}

// ─── Stats block ──────────────────────────────────────────────────────────────

/** PostgREST's total from a Content-Range such as `0-4/12`; null when absent or not a number. */
function rangeTotal(res: Response): number | null {
  const match = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "")
  return match?.[1] !== undefined ? Number(match[1]) : null
}

/**
 * How many rows a PostgREST request counts, from its Content-Range. A HEAD is tried first; a proxy
 * that drops the header from it is asked again with a one-row GET. Null when neither says, so the
 * card never shows a count nobody gave (it showed 0 beside seven rows).
 */
async function rowCount(url: string, headers: Record<string, string>): Promise<number | null> {
  const head = await fetch(url, { method: "HEAD", headers })
  if (!head.ok) return null
  const fromHead = rangeTotal(head)
  if (fromHead !== null) return fromHead
  const get = await fetch(url, { headers: { ...headers, Range: "0-0", "Range-Unit": "items" } })
  return get.ok ? rangeTotal(get) : null
}

/** The columns to select to count a table's rows: its model's key, or `id` when there is no model. */
function keySelectFor(models: readonly ModelConfig[], table: string | undefined): string {
  const model = modelForTable(models, table)
  return model === undefined ? "id" : keySelect(model)
}

export function StatsBlock({ block }: { block: DashboardBlock }): React.ReactElement {
  const client = useAdminClient()
  const config = useAdminConfig()
  const [count, setCount] = useState<number | null>(null)
  const [trend, setTrend] = useState<number | null>(null)
  // Once the reads have answered, a count still null is unknown, shown as a dash and never as 0.
  const [settled, setSettled] = useState(false)
  // The week's count reads created_at, which only some models have.
  const dated = hasCreatedAt(config.models, block.model)
  // A model's own key columns: it need not have an `id`. A table Studio has no model for keeps `id`.
  const select = keySelectFor(config.models, block.model)

  useEffect(() => {
    if (!block.model) return
    void (async () => {
      try {
        const url = `${client.url}/rest/v1/${block.model}?select=${select}`
        const headers = studioRestHeaders(client, { Prefer: "count=exact" })
        const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString()
        const [total, week] = await Promise.all([
          rowCount(url, headers),
          dated ? rowCount(`${url}&created_at=gte.${weekAgo}`, headers) : Promise.resolve(null),
        ])
        setCount(total)
        setTrend(week)
      } catch {
        setCount(null)
      } finally {
        setSettled(true)
      }
    })()
  }, [client, block.model, dated, select])

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">{block.title}</h3>
      <div className="text-3xl font-bold text-foreground">{count ?? (settled ? "-" : "…")}</div>
      {trend !== null && trend > 0 && (
        <p className="text-xs text-emerald-500 mt-1">+{trend} this week</p>
      )}
    </div>
  )
}

// ─── Recent block ─────────────────────────────────────────────────────────────

export function RecentBlock({ block }: { block: DashboardBlock }): React.ReactElement {
  const client = useAdminClient()
  const config = useAdminConfig()
  const { currentLocale, defaultLocale } = useLocale()
  const [items, setItems] = useState<Record<string, unknown>[]>([])

  const modelConfig = modelForTable(config.models, block.model)
  const dated = hasCreatedAt(config.models, block.model)

  useEffect(() => {
    const model = block.model
    if (!model) return
    void (async () => {
      try {
        const query = client.from(model).select()
        // Newest first where the model records when a row was made; asking for created_at elsewhere answers 400.
        const result = await (dated ? query.order("created_at", { ascending: false }) : query).limit(5)
        const rows: unknown = result.data
        if (Array.isArray(rows)) setItems(rows.filter(isJsonObject))
      } catch {
        setItems([])
      }
    })()
  }, [client, block.model, dated])

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">{block.title}</h3>
      <ul className="space-y-1">
        {items.map((item, i) => {
          // A localized title is a JSON object; `String()` of it read "[object Object]".
          const label = recordLabel(item, modelConfig, currentLocale, defaultLocale) ?? (modelConfig ? keyLabel(modelConfig, item) : `Item ${i + 1}`)
          const href = modelConfig ? recordHref(modelConfig, recordIdOf(modelConfig, item)) : undefined
          return (
            <li key={i} className="py-1.5 border-b border-border last:border-0 text-sm text-foreground">
              {href ? (
                // A router link: a plain href left out Studio's base path and opened the app instead.
                <TextLink to={href} tone="muted" className="block truncate text-foreground hover:text-primary">{label}</TextLink>
              ) : (
                <span className="truncate block">{label}</span>
              )}
            </li>
          )
        })}
        {items.length === 0 && (
          <li className="text-sm text-muted-foreground">
            {modelConfig ? (
              <TextLink to={`/models/${modelConfig.name}/create`} tone="muted" className="text-foreground hover:text-primary">
                Create your first {modelConfig.label} →
              </TextLink>
            ) : "No items yet"}
          </li>
        )}
      </ul>
    </div>
  )
}

// ─── Auth block ───────────────────────────────────────────────────────────────

/**
 * How many users the project has: the server's X-Total-Count for a one-row page. Counting the rows
 * of a page capped the figure at the page size.
 */
async function fetchUserTotal(client: SupatypeClient): Promise<number | null> {
  const at = { filter: "", page: 0, perPage: 1 }
  const res = await fetch(`${client.url}/auth/v1/admin${authUserListPath(at)}`, { headers: studioRestHeaders(client) })
  if (!res.ok) return null
  return userListTotal(res, at, (await readJson(res, isUserListBody)).users.length)
}

/** Sign-ups over the last seven days, from the same function the sign-ups chart reads. */
async function fetchSignupsThisWeek(client: SupatypeClient): Promise<number | null> {
  const res = await fetch(`${client.url}/rest/v1/rpc/daily_signups?days=7`, {
    headers: studioRestHeaders(client, { "Accept-Profile": "supatype" }),
  })
  if (!res.ok) return null
  return (await readJson(res, isDailyRows)).reduce((sum, row) => sum + row.count, 0)
}

export function AuthBlock(): React.ReactElement {
  const client = useAdminClient()
  const [total, setTotal] = useState<number | null>(null)
  const [newThisWeek, setNewThisWeek] = useState<number | null>(null)
  // A total the server did not give reads as a dash, never as 0.
  const [settled, setSettled] = useState(false)

  useEffect(() => {
    void fetchUserTotal(client).then((n) => { setTotal(n); setSettled(true) }, () => setSettled(true))
    void fetchSignupsThisWeek(client).then(setNewThisWeek, () => setNewThisWeek(null))
  }, [client])

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Total Users</h3>
      <div className="text-3xl font-bold text-foreground">{total ?? (settled ? "-" : "…")}</div>
      {newThisWeek !== null && newThisWeek > 0 && (
        <p className="text-xs text-emerald-500 mt-1">+{newThisWeek} this week</p>
      )}
    </div>
  )
}

// ─── Storage block ────────────────────────────────────────────────────────────

/** "12.0 MB of 500.0 MB" when the plan has a limit, the size alone otherwise, a dash when unknown. */
function sizeText(figure: SizeFigure | null, settled: boolean): string {
  if (figure === null) return settled ? "-" : "…"
  const used = formatBytes(figure.usedBytes)
  return figure.limitBytes === null ? used : `${used} of ${formatBytes(figure.limitBytes)}`
}

export function StorageBlock(): React.ReactElement {
  const client = useAdminClient()
  const { readout, settled } = useSizeReadout(client)
  const fileCount = readout?.fileCount ?? null

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Storage Used</h3>
      <div className="text-3xl font-bold text-foreground">{sizeText(readout?.storage ?? null, settled)}</div>
      {fileCount !== null && (
        <p className="text-xs text-muted-foreground mt-1">{fileCount.toLocaleString()} files</p>
      )}
    </div>
  )
}

// ─── Quick actions block ──────────────────────────────────────────────────────

export function QuickActionsBlock(): React.ReactElement {
  const config = useAdminConfig()
  // Creating a record is a change; a viewer is offered the globals to read and nothing to create.
  // Every model: stopping at the first four left the rest (a fifth model, Comment) out with no way to tell.
  const creatable = useContentWriteOffered() ? config.models : []
  if (config.globals.length === 0 && creatable.length === 0) return <></>

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">Quick Actions</h3>
      <div className="flex flex-wrap gap-2">
        {config.globals.map((g) => (
          <ButtonLink key={g.name} to={`/models/globals/${g.name}`} size="xs">
            {g.label}
          </ButtonLink>
        ))}
        {creatable.map((m) => (
          <ButtonLink key={m.name} to={`/models/${m.name}/create`} size="xs">
            + {m.label}
          </ButtonLink>
        ))}
      </div>
    </div>
  )
}

// ─── Signups chart ────────────────────────────────────────────────────────────

type DailyRow = { day: string; count: number }

/** `daily_signups` and `daily_content_creates`: `RETURNS TABLE(day DATE, count INT)`. */
const isDailyRows: Guard<DailyRow[]> = isArrayOf(isShape({ day: isString, count: isNumber }))

function SignupsChartBlock(): React.ReactElement {
  const client = useAdminClient()
  const [data, setData] = useState<DailyRow[]>([])

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(
          `${client.url}/rest/v1/rpc/daily_signups?days=30`,
          { headers: studioRestHeaders(client, { "Accept-Profile": "supatype" }) },
        )
        if (res.ok) setData(await readJson(res, isDailyRows))
      } catch { /* leave empty */ }
    })()
  }, [client])

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">
        New Signups: last 30 days
      </h3>
      {data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No signup data yet</p>
      ) : (
        <ChartContainer config={{ count: { label: "Signups", color: "hsl(262 80% 60%)" } }} className="h-36">
          <AreaChart data={data} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
            <defs>
              <linearGradient id="signupsFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-count)" stopOpacity={0.3} />
                <stop offset="95%" stopColor="var(--color-count)" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              tickFormatter={(v: string) => v.slice(5)} tickLine={false} axisLine={false} interval="preserveStartEnd" />
            <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} allowDecimals={false} />
            <ChartTooltip content={<ChartTooltipContent labelFormatter={(l) => `${l}`} />} />
            <Area dataKey="count" stroke="var(--color-count)" fill="url(#signupsFill)" strokeWidth={2} dot={false} />
          </AreaChart>
        </ChartContainer>
      )}
    </div>
  )
}

// ─── DB size block ────────────────────────────────────────────────────────────

export function DbSizeBlock(): React.ReactElement {
  const client = useAdminClient()
  const { readout, settled } = useSizeReadout(client)

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Database Size</h3>
      <div className="text-3xl font-bold text-foreground">{sizeText(readout?.db ?? null, settled)}</div>
      <p className="text-xs text-muted-foreground mt-1">Total on-disk size including indexes</p>
    </div>
  )
}

// ─── Content chart block ──────────────────────────────────────────────────────

function ContentChartBlock({ block }: { block: DashboardBlock }): React.ReactElement {
  const client = useAdminClient()
  const config = useAdminConfig()
  const [data, setData] = useState<DailyRow[]>([])

  // Rows per day by created_at, so only a model that has one: a stored layout may name one that does not.
  const model = block.model ?? firstModelWithCreatedAt(config.models)?.tableName
  const charted = hasCreatedAt(config.models, model)

  useEffect(() => {
    if (!model || !charted) return
    void (async () => {
      try {
        const res = await fetch(
          `${client.url}/rest/v1/rpc/daily_content_creates`,
          {
            method: "POST",
            headers: studioRestHeaders(client, {
              "Content-Profile": "supatype",
              "Accept-Profile": "supatype",
              "Content-Type": "application/json",
            }),
            body: JSON.stringify({ table_name: model, days: 30 }),
          },
        )
        if (res.ok) setData(await readJson(res, isDailyRows))
      } catch { /* leave empty */ }
    })()
  }, [client, model, charted])

  return (
    <div className="p-5">
      <h3 className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">
        {block.title}
      </h3>
      {data.length === 0 ? (
        <p className="text-sm text-muted-foreground">No data yet</p>
      ) : (
        <ChartContainer config={{ count: { label: "Created", color: "hsl(142 70% 50%)" } }} className="h-36">
          <BarChart data={data} margin={{ top: 4, right: 4, left: -24, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }}
              tickFormatter={(v: string) => v.slice(5)} tickLine={false} axisLine={false} interval="preserveStartEnd" />
            <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} allowDecimals={false} />
            <ChartTooltip content={<ChartTooltipContent labelFormatter={(l) => `${l}`} />} />
            <Bar dataKey="count" fill="var(--color-count)" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ChartContainer>
      )}
    </div>
  )
}

// ─── Icons ────────────────────────────────────────────────────────────────────

function EyeIcon(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

function EyeOffIcon(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94" />
      <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function generateDefaultBlocks(models: ModelConfig[]): DashboardBlock[] {
  const charted = firstModelWithCreatedAt(models)
  const blocks: DashboardBlock[] = [
    { id: "block-quick-actions",   type: "quick-actions",  title: "Quick Actions",             visible: true },
    { id: "block-auth-users",      type: "auth",           title: "Total Users",               visible: true },
    { id: "block-storage",         type: "storage",        title: "Storage",                   visible: true },
    { id: "block-signups-chart",   type: "signups-chart",  title: "New Signups",               visible: true },
    { id: "block-db-size",         type: "db-size",        title: "Database Size",             visible: true },
    ...(charted ? [{ id: `block-content-chart-${charted.tableName}`, type: "content-chart" as const, title: `${charted.labelPlural} Created`, visible: true, model: charted.tableName }] : []),
  ]
  for (const m of models.slice(0, 3)) {
    blocks.push({ id: `block-stats-${m.tableName}`,  type: "stats",  title: `Total ${m.labelPlural}`,  visible: true, model: m.tableName })
    blocks.push({ id: `block-recent-${m.tableName}`, type: "recent", title: `Recent ${m.labelPlural}`, visible: true, model: m.tableName })
  }
  return blocks
}

function normalizeLayout(layout: unknown, models: ModelConfig[]): DashboardBlock[] {
  if (!Array.isArray(layout)) return generateDefaultBlocks(models)
  const modelNames = new Set(models.map((m) => m.tableName))
  const result: DashboardBlock[] = []

  for (let i = 0; i < layout.length; i += 1) {
    const item: unknown = layout[i]
    if (!item || typeof item !== "object") continue

    const candidate = item as Partial<DashboardBlock>
    const fallbackType: DashboardBlock["type"] = "custom"
    const type = typeof candidate.type === "string"
      ? candidate.type as DashboardBlock["type"]
      : fallbackType
    const title = typeof candidate.title === "string" && candidate.title.length > 0
      ? candidate.title
      : "Untitled Block"
    const visible = typeof candidate.visible === "boolean" ? candidate.visible : true
    const id = typeof candidate.id === "string" && candidate.id.length > 0
      ? candidate.id
      : `block-${type}-${i}`
    const model = typeof candidate.model === "string" && modelNames.has(candidate.model)
      ? candidate.model
      : undefined

    result.push({
      id,
      type,
      title,
      visible,
      ...(model !== undefined && { model }),
    })
  }

  return result.length > 0 ? result : generateDefaultBlocks(models)
}
