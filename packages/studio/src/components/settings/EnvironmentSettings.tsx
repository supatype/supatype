import React, { useCallback, useEffect, useState } from "react"
import { ErrorBanner } from "../ErrorBanner.js"
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Input,
  LoadingSettingsCard,
  Notice,
  PageHeader,
  SavedNotice,
  Select,
  Switch,
  Table,
  Td,
  Textarea,
  Th,
} from "../ui.js"
import { SettingRow, type SettingRowState } from "./SettingRow.js"
import {
  appMcpChanges,
  appMcpDraft,
  publishingChanges,
  publishingDraft,
  REALTIME_CHANNEL_MODES,
  realtimeChanges,
  realtimeDraft,
  siteChanges,
  siteDraft,
  STUDIO_ROLE_OPTIONS,
  type AppMcpDraft,
  type AppMcpSection,
  type DraftCheck,
  type DraftVisibilityRole,
  type EnvironmentSettingsApi,
  type EnvironmentSettingsSnapshot,
  type LimitsDraft,
  type PublishingDraft,
  type PublishingSection,
  type RealtimeChannelMode,
  type RealtimeDraft,
  type RealtimeSection,
  type SettingChange,
  type SettingEntrySummary,
  type SettingsSection,
  type SiteSection,
} from "../../lib/environment-settings.js"

export interface EnvironmentSettingsProps {
  api: EnvironmentSettingsApi
  /** Whether the signed-in role may change settings. Defaults to true; the server still refuses. */
  canEdit?: boolean
  /** Whether the signed-in role owns the project and may unlock config-owned keys. */
  canUnlock?: boolean
}

type SetSnapshot = React.Dispatch<React.SetStateAction<EnvironmentSettingsSnapshot | null>>

interface SectionForm<TDraft> {
  draft: TDraft
  errors: Record<string, string>
  check: DraftCheck
  savedAt: number | null
  edit: (next: TDraft) => void
  save: () => Promise<void>
}

interface EnvironmentSettingsContext {
  snapshot: EnvironmentSettingsSnapshot
  canEdit: boolean
  canUnlock: boolean
  busy: boolean
  save: (changes: SettingChange[]) => Promise<boolean>
  unlock: (section: SettingsSection, key: string) => Promise<void>
}

interface AppMcpRowProps {
  ctx: EnvironmentSettingsContext
  section: AppMcpSection
  form: SectionForm<AppMcpDraft>
}

interface PublishingRowProps {
  ctx: EnvironmentSettingsContext
  section: PublishingSection
  form: SectionForm<PublishingDraft>
}

interface RealtimeRowProps {
  ctx: EnvironmentSettingsContext
  section: RealtimeSection
  form: SectionForm<RealtimeDraft>
}

const ROLE_LABEL: Record<DraftVisibilityRole, string> = {
  admin: "Admin",
  developer: "Developer",
  editor: "Editor",
  viewer: "Viewer",
}

const CHANNEL_LABEL: Record<RealtimeChannelMode, string> = {
  open: "Open",
  declared: "Declared only",
}

const LIMIT_FIELDS = [
  { key: "perUserInFlight", label: "Per user in flight", aria: "Per-user in flight limit" },
  { key: "perUserPerMinute", label: "Per user per minute", aria: "Per-user per minute limit" },
  { key: "perProjectInFlight", label: "Per project in flight", aria: "Per-project in flight limit" },
] as const

const TTL_FIELDS = [
  {
    key: "previewDefaultTtl",
    label: "Default preview lifetime",
    description: "Seconds a minted link lasts when no lifetime is requested.",
    aria: "Default preview lifetime",
  },
  {
    key: "previewMaxRecordTtl",
    label: "Record preview maximum",
    description: "Longest a single-record preview link may last, in seconds.",
    aria: "Record preview maximum",
  },
  {
    key: "previewMaxProjectTtl",
    label: "Project preview maximum",
    description: "Longest a project-wide preview link may last, in seconds.",
    aria: "Project preview maximum",
  },
] as const

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

function useSettingsSnapshot(api: EnvironmentSettingsApi): {
  snapshot: EnvironmentSettingsSnapshot | null
  setSnapshot: SetSnapshot
  loading: boolean
  error: string | null
  load: () => Promise<void>
} {
  const [snapshot, setSnapshot] = useState<EnvironmentSettingsSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setSnapshot(await api.list())
    } catch (err) {
      setError(errorMessage(err, "Could not load settings"))
    } finally {
      setLoading(false)
    }
  }, [api])
  useEffect(() => {
    void load()
  }, [load])
  return { snapshot, setSnapshot, loading, error, load }
}

function useActionRunner(): {
  busy: boolean
  actionError: string | null
  run: <T>(work: () => Promise<T>, fallback: string) => Promise<T | null>
} {
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const run = useCallback(async <T,>(work: () => Promise<T>, fallback: string): Promise<T | null> => {
    setBusy(true)
    setActionError(null)
    try {
      return await work()
    } catch (err) {
      setActionError(errorMessage(err, fallback))
      return null
    } finally {
      setBusy(false)
    }
  }, [])
  return { busy, actionError, run }
}

function useSettingsActions(api: EnvironmentSettingsApi, setSnapshot: SetSnapshot) {
  const { busy, actionError, run } = useActionRunner()
  const save = useCallback(
    async (changes: SettingChange[]): Promise<boolean> => {
      const result = await run(async () => {
        for (const change of changes) {
          setSnapshot(await api.update(change.section, change.key, change.value))
        }
        return true
      }, "Could not save settings")
      return result ?? false
    },
    [api, run, setSnapshot],
  )
  const unlock = useCallback(
    async (section: SettingsSection, key: string): Promise<void> => {
      await run(async () => {
        setSnapshot(await api.unlock(section, key))
      }, "Could not unlock setting")
    },
    [api, run, setSnapshot],
  )
  return { busy, actionError, save, unlock }
}

function useSectionForm<TDraft>(
  ctx: EnvironmentSettingsContext,
  initial: TDraft,
  build: (draft: TDraft) => DraftCheck,
): SectionForm<TDraft> {
  const [draft, setDraft] = useState<TDraft>(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [savedAt, setSavedAt] = useState<number | null>(null)
  const check = build(draft)
  const edit = (next: TDraft): void => {
    setDraft(next)
    setErrors({})
    setSavedAt(null)
  }
  const save = async (): Promise<void> => {
    setErrors(check.errors)
    if (Object.keys(check.errors).length > 0 || check.changes.length === 0) return
    if (await ctx.save(check.changes)) setSavedAt(Date.now())
  }
  return { draft, errors, check, savedAt, edit, save }
}

function inputReadOnly(entry: SettingEntrySummary, ctx: EnvironmentSettingsContext): boolean {
  return entry.locked || !ctx.canEdit
}

function controlDisabled(entry: SettingEntrySummary, ctx: EnvironmentSettingsContext): boolean {
  return entry.locked || !ctx.canEdit || ctx.busy
}

function rowState(
  ctx: EnvironmentSettingsContext,
  entry: SettingEntrySummary,
  error: string | null,
  section: SettingsSection,
  key: string,
): SettingRowState {
  return {
    entry,
    error,
    canUnlock: ctx.canUnlock,
    busy: ctx.busy,
    onUnlock: () => {
      void ctx.unlock(section, key)
    },
  }
}

interface SaveFooterProps {
  label: string
  form: { check: DraftCheck; savedAt: number | null; save: () => Promise<void> }
  ctx: { canEdit: boolean; busy: boolean }
}

function SaveFooter({ label, form, ctx }: SaveFooterProps): React.ReactElement {
  const disabled = !ctx.canEdit || ctx.busy || !form.check.dirty
  return (
    <div className="flex items-center gap-2">
      <SavedNotice at={form.savedAt} />
      <Button type="button" variant="primary" size="xs" disabled={disabled} onClick={() => { void form.save() }}>
        {label}
      </Button>
    </div>
  )
}

interface SectionCardProps {
  heading: { title: string; description: string }
  footer: React.ReactNode
  children: React.ReactNode
}

function SectionCard({ heading, footer, children }: SectionCardProps): React.ReactElement {
  return (
    <Card>
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold text-foreground">{heading.title}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">{heading.description}</p>
      </div>
      <div className="overflow-x-auto">
        <Table>
          <thead>
            <tr className="border-b border-border bg-muted/40">
              <Th className="px-4 py-2.5">Setting</Th>
              <Th className="px-4 py-2.5">Value</Th>
              <Th className="px-4 py-2.5">Source</Th>
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </Table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
        <p className="text-xs text-muted-foreground">Changes and unlocks are recorded in the audit log.</p>
        {footer}
      </div>
    </Card>
  )
}

function AppMcpCard({ ctx }: { ctx: EnvironmentSettingsContext }): React.ReactElement {
  const section = ctx.snapshot.appMcp
  const form = useSectionForm(ctx, appMcpDraft(section), (draft) => appMcpChanges(section, draft))
  return (
    <SectionCard
      heading={{ title: "App MCP", description: "The MCP server your app's signed-in users connect their agents to." }}
      footer={<SaveFooter label="Save app MCP" form={form} ctx={ctx} />}
    >
      <AppMcpRows ctx={ctx} section={section} form={form} />
    </SectionCard>
  )
}

function AppMcpRows(props: AppMcpRowProps): React.ReactElement {
  return (
    <>
      <AppMcpEnabledRow {...props} />
      <AppMcpNameRow {...props} />
      <AppMcpInstructionsRow {...props} />
      <AppMcpConsentUrlRow {...props} />
      <AppMcpDynamicRegistrationRow {...props} />
      <AppMcpLimitsRow {...props} />
    </>
  )
}

function AppMcpEnabledRow({ ctx, section, form }: AppMcpRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Enabled"
      description="Answer the app MCP at /mcp/v1 for signed-in app users."
      control={
        <Switch
          checked={form.draft.enabled}
          label="App MCP enabled"
          disabled={controlDisabled(section.enabled, ctx)}
          onChange={(enabled) => form.edit({ ...form.draft, enabled })}
        />
      }
      state={rowState(ctx, section.enabled, form.errors["enabled"] ?? null, "appMcp", "enabled")}
    />
  )
}

function AppMcpNameRow({ ctx, section, form }: AppMcpRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Name"
      description="What clients and the approval page call this server."
      control={
        <Input
          aria-label="App MCP name"
          value={form.draft.name}
          readOnly={inputReadOnly(section.name, ctx)}
          disabled={ctx.busy}
          onChange={(e) => form.edit({ ...form.draft, name: e.target.value })}
        />
      }
      state={rowState(ctx, section.name, form.errors["name"] ?? null, "appMcp", "name")}
    />
  )
}

function AppMcpInstructionsRow({ ctx, section, form }: AppMcpRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Instructions"
      description="Sent to agents when they connect."
      control={
        <Textarea
          face="prose"
          aria-label="App MCP instructions"
          value={form.draft.instructions}
          readOnly={inputReadOnly(section.instructions, ctx)}
          disabled={ctx.busy}
          onChange={(e) => form.edit({ ...form.draft, instructions: e.target.value })}
        />
      }
      state={rowState(ctx, section.instructions, form.errors["instructions"] ?? null, "appMcp", "instructions")}
    />
  )
}

function AppMcpConsentUrlRow({ ctx, section, form }: AppMcpRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Approval page"
      description="Your own approval page. Leave blank to use Supatype's default page."
      control={
        <Input
          aria-label="Approval page URL"
          placeholder="https://app.example.com/oauth/consent"
          value={form.draft.consentUrl}
          readOnly={inputReadOnly(section.consentUrl, ctx)}
          disabled={ctx.busy}
          onChange={(e) => form.edit({ ...form.draft, consentUrl: e.target.value })}
        />
      }
      state={rowState(ctx, section.consentUrl, form.errors["consentUrl"] ?? null, "appMcp", "consentUrl")}
    />
  )
}

function AppMcpDynamicRegistrationRow({ ctx, section, form }: AppMcpRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Dynamic registration"
      description="Let agents register themselves. Turn off to allow only clients you registered."
      control={
        <Switch
          checked={form.draft.dynamicRegistration}
          label="Dynamic registration"
          disabled={controlDisabled(section.dynamicRegistration, ctx)}
          onChange={(dynamicRegistration) => form.edit({ ...form.draft, dynamicRegistration })}
        />
      }
      state={rowState(
        ctx,
        section.dynamicRegistration,
        form.errors["dynamicRegistration"] ?? null,
        "appMcp",
        "dynamicRegistration",
      )}
    />
  )
}

function LimitInput(props: {
  label: string
  ariaLabel: string
  value: string
  readOnly: boolean
  disabled: boolean
  onChange: (value: string) => void
}): React.ReactElement {
  return (
    <label className="block text-xs text-muted-foreground">
      {props.label}
      <Input
        className="mt-1"
        inputMode="numeric"
        aria-label={props.ariaLabel}
        value={props.value}
        readOnly={props.readOnly}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.value)}
      />
    </label>
  )
}

function LimitsInputs({ limits, readOnly, disabled, onChange }: {
  limits: LimitsDraft
  readOnly: boolean
  disabled: boolean
  onChange: (patch: Partial<LimitsDraft>) => void
}): React.ReactElement {
  const input = { readOnly, disabled }
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
      {LIMIT_FIELDS.map((field) => (
        <LimitInput
          key={field.key}
          {...input}
          label={field.label}
          ariaLabel={field.aria}
          value={limits[field.key]}
          onChange={(value) => onChange({ [field.key]: value })}
        />
      ))}
    </div>
  )
}

function AppMcpLimitsRow({ ctx, section, form }: AppMcpRowProps): React.ReactElement {
  const { errors } = form
  const setLimits = (patch: Partial<LimitsDraft>): void => {
    form.edit({ ...form.draft, limits: { ...form.draft.limits, ...patch } })
  }
  const error =
    errors["limits.perUserInFlight"] ?? errors["limits.perUserPerMinute"] ?? errors["limits.perProjectInFlight"] ?? null
  return (
    <SettingRow
      label="Limits"
      description="Optional caps. Leave a field blank to use the platform default."
      control={
        <LimitsInputs
          limits={form.draft.limits}
          readOnly={inputReadOnly(section.limits, ctx)}
          disabled={ctx.busy}
          onChange={setLimits}
        />
      }
      state={rowState(ctx, section.limits, error, "appMcp", "limits")}
    />
  )
}

function withRole(roles: readonly string[], role: string, on: boolean): string[] {
  return STUDIO_ROLE_OPTIONS.filter((candidate) => (candidate === role ? on : roles.includes(candidate)))
}

function PublishingCard({ ctx }: { ctx: EnvironmentSettingsContext }): React.ReactElement {
  const section = ctx.snapshot.publishing
  const form = useSectionForm(ctx, publishingDraft(section), (draft) => publishingChanges(section, draft))
  return (
    <SectionCard
      heading={{ title: "Publishing", description: "Draft visibility and preview link lifetimes for versioned models." }}
      footer={<SaveFooter label="Save publishing" form={form} ctx={ctx} />}
    >
      <PublishingRows ctx={ctx} section={section} form={form} />
    </SectionCard>
  )
}

function PublishingRows(props: PublishingRowProps): React.ReactElement {
  return (
    <>
      <PublishingVisibilityRow {...props} />
      <PublishingTtlRows {...props} />
      <PublishingScopeRow {...props} />
    </>
  )
}

function RoleCheckboxes({ roles, disabled, onToggle }: {
  roles: readonly string[]
  disabled: boolean
  onToggle: (role: string, on: boolean) => void
}): React.ReactElement {
  return (
    <div className="flex flex-wrap gap-3">
      {STUDIO_ROLE_OPTIONS.map((role) => (
        <Checkbox
          key={role}
          label={ROLE_LABEL[role]}
          checked={roles.includes(role)}
          disabled={disabled}
          onChange={(e) => onToggle(role, e.target.checked)}
        />
      ))}
    </div>
  )
}

function PublishingVisibilityRow({ ctx, section, form }: PublishingRowProps): React.ReactElement {
  const toggle = (role: string, on: boolean): void => {
    form.edit({ ...form.draft, draftVisibility: withRole(form.draft.draftVisibility, role, on) })
  }
  return (
    <SettingRow
      label="Draft visibility"
      description="Studio roles that see every unpublished draft and its history. The record's creator always sees their own."
      control={
        <RoleCheckboxes
          roles={form.draft.draftVisibility}
          disabled={controlDisabled(section.draftVisibility, ctx)}
          onToggle={toggle}
        />
      }
      state={rowState(
        ctx,
        section.draftVisibility,
        form.errors["draftVisibility"] ?? null,
        "publishing",
        "draftVisibility",
      )}
    />
  )
}

function PublishingTtlRow({ ctx, section, form, field }: PublishingRowProps & {
  field: (typeof TTL_FIELDS)[number]
}): React.ReactElement {
  const entry = section[field.key]
  return (
    <SettingRow
      label={field.label}
      description={field.description}
      control={
        <Input
          aria-label={field.aria}
          inputMode="numeric"
          value={form.draft[field.key]}
          readOnly={inputReadOnly(entry, ctx)}
          disabled={ctx.busy}
          onChange={(e) => form.edit({ ...form.draft, [field.key]: e.target.value })}
        />
      }
      state={rowState(ctx, entry, form.errors[field.key] ?? null, "publishing", field.key)}
    />
  )
}

function PublishingTtlRows({ ctx, section, form }: PublishingRowProps): React.ReactElement {
  return (
    <>
      {TTL_FIELDS.map((field) => (
        <PublishingTtlRow key={field.key} ctx={ctx} section={section} form={form} field={field} />
      ))}
    </>
  )
}

function PublishingScopeRow({ ctx, section, form }: PublishingRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Project-scoped preview links"
      description="Allow links that cover every draft in the project. Record links keep working either way."
      control={
        <Checkbox
          label="Allow project-scoped preview links"
          checked={form.draft.previewAllowProjectScope}
          disabled={controlDisabled(section.previewAllowProjectScope, ctx)}
          onChange={(e) => form.edit({ ...form.draft, previewAllowProjectScope: e.target.checked })}
        />
      }
      state={rowState(
        ctx,
        section.previewAllowProjectScope,
        form.errors["previewAllowProjectScope"] ?? null,
        "publishing",
        "previewAllowProjectScope",
      )}
    />
  )
}

function RealtimeCard({ ctx }: { ctx: EnvironmentSettingsContext }): React.ReactElement {
  const section = ctx.snapshot.realtime
  const form = useSectionForm(ctx, realtimeDraft(section), (draft) => realtimeChanges(section, draft))
  return (
    <SectionCard
      heading={{ title: "Realtime", description: "Channel access for undeclared topics and how often held channels are re-checked." }}
      footer={<SaveFooter label="Save realtime" form={form} ctx={ctx} />}
    >
      <RealtimeRows ctx={ctx} section={section} form={form} />
    </SectionCard>
  )
}

function RealtimeRows(props: RealtimeRowProps): React.ReactElement {
  return (
    <>
      <RealtimeChannelsRow {...props} />
      <RealtimeRecheckRow {...props} />
    </>
  )
}

function RealtimeChannelsRow({ ctx, section, form }: RealtimeRowProps): React.ReactElement {
  const setChannels = (value: string): void => {
    const mode = REALTIME_CHANNEL_MODES.find((candidate) => candidate === value)
    if (mode !== undefined) form.edit({ ...form.draft, channels: mode })
  }
  return (
    <SettingRow
      label="Channels"
      description="Open: undeclared topics may broadcast and use presence. Declared only: only topics the schema declares."
      control={
        <Select
          aria-label="Realtime channels"
          value={form.draft.channels}
          disabled={controlDisabled(section.channels, ctx)}
          onChange={(e) => setChannels(e.target.value)}
        >
          {REALTIME_CHANNEL_MODES.map((mode) => (
            <option key={mode} value={mode}>{CHANNEL_LABEL[mode]}</option>
          ))}
        </Select>
      }
      state={rowState(ctx, section.channels, form.errors["channels"] ?? null, "realtime", "channels")}
    />
  )
}

function RealtimeRecheckRow({ ctx, section, form }: RealtimeRowProps): React.ReactElement {
  return (
    <SettingRow
      label="Recheck interval"
      description="Seconds between re-checks of every held channel (1 to 86400)."
      control={
        <Input
          aria-label="Recheck interval in seconds"
          inputMode="numeric"
          value={form.draft.recheckSeconds}
          readOnly={inputReadOnly(section.recheckSeconds, ctx)}
          disabled={ctx.busy}
          onChange={(e) => form.edit({ ...form.draft, recheckSeconds: e.target.value })}
        />
      }
      state={rowState(ctx, section.recheckSeconds, form.errors["recheckSeconds"] ?? null, "realtime", "recheckSeconds")}
    />
  )
}

function SiteCard({ ctx, section }: { ctx: EnvironmentSettingsContext; section: SiteSection }): React.ReactElement {
  const form = useSectionForm(ctx, siteDraft(section), (draft) => siteChanges(section, draft))
  const entry = section.frameAncestors
  return (
    <SectionCard
      heading={{ title: "Hosted site", description: "How the static site this environment serves may be used by other pages." }}
      footer={<SaveFooter label="Save hosted site" form={form} ctx={ctx} />}
    >
      <SettingRow
        label="Sites that may embed this one"
        description="Pages on these origins may show the site in a frame. The site itself and Studio always may. Enter * to allow any site."
        control={
          <Textarea
            aria-label="Sites that may embed this one, one per line"
            rows={4}
            wrap="off"
            spellCheck={false}
            className="min-w-[18rem] text-xs"
            placeholder="https://partner.example.com"
            value={form.draft.frameAncestors}
            readOnly={inputReadOnly(entry, ctx)}
            disabled={ctx.busy}
            onChange={(e) => form.edit({ frameAncestors: e.target.value })}
          />
        }
        state={{
          ...rowState(ctx, entry, form.errors["frameAncestors"] ?? null, "site", "frameAncestors"),
          emptyList: "no other sites",
        }}
      />
    </SectionCard>
  )
}

function SettingsSections({ ctx }: { ctx: EnvironmentSettingsContext }): React.ReactElement {
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>Environment</span>
        <Badge variant="outline">{ctx.snapshot.environment}</Badge>
      </div>
      {!ctx.canEdit ? (
        <Notice>
          Your Studio role can view these settings but cannot change them. Owners, admins and developers can change
          settings, and only the project owner can unlock a config-owned key.
        </Notice>
      ) : null}
      <AppMcpCard ctx={ctx} />
      <PublishingCard ctx={ctx} />
      <RealtimeCard ctx={ctx} />
      {ctx.snapshot.site !== undefined ? <SiteCard ctx={ctx} section={ctx.snapshot.site} /> : null}
    </>
  )
}

function SettingsIntro(): React.ReactElement {
  return (
    <>
      <PageHeader title="Environment settings" />
      <p className="text-sm text-muted-foreground">
        App MCP, publishing, realtime and hosted site settings for this environment. A value set in supatype.config.ts wins over
        Studio and the MCP unless the project owner unlocks that key.
      </p>
    </>
  )
}

/**
 * Per-environment app MCP, publishing, realtime and hosted site settings, with the source of each key, read-only
 * config-owned keys, owner unlock and draft/save validation. The same forms on self-host and Cloud;
 * the host supplies `api`.
 */
export function EnvironmentSettings({
  api,
  canEdit = true,
  canUnlock = false,
}: EnvironmentSettingsProps): React.ReactElement {
  const loaded = useSettingsSnapshot(api)
  const actions = useSettingsActions(api, loaded.setSnapshot)
  const { snapshot, loading, error, load } = loaded
  return (
    <div className="max-w-3xl space-y-6">
      <SettingsIntro />
      {error !== null ? (
        <ErrorBanner message={`Failed to load settings: ${error}`} onRetry={() => { void load() }} />
      ) : null}
      {actions.actionError !== null ? <ErrorBanner message={actions.actionError} /> : null}
      {loading && snapshot === null ? <LoadingSettingsCard rows={4} /> : null}
      {snapshot !== null ? (
        <SettingsSections
          ctx={{ snapshot, canEdit, canUnlock, busy: actions.busy, save: actions.save, unlock: actions.unlock }}
        />
      ) : null}
    </div>
  )
}
