import React, { useState } from "react"
import { Badge, Button, Dialog, Td } from "../ui.js"
import {
  formatSettingValue,
  SETTING_SOURCE_LABEL,
  SETTING_SOURCE_VARIANT,
  type SettingEntrySummary,
  type SettingSource,
} from "../../lib/environment-settings.js"

/** The Badge naming where one setting's effective value comes from. */
export function SettingSourceBadge({ source }: { source: SettingSource }): React.ReactElement {
  return <Badge variant={SETTING_SOURCE_VARIANT[source]}>{SETTING_SOURCE_LABEL[source]}</Badge>
}

interface UnlockPromptProps {
  label: string
  busy: boolean
  onConfirm: () => void
  onClose: () => void
}

function UnlockPrompt({ label, busy, onConfirm, onClose }: UnlockPromptProps): React.ReactElement {
  const actions = (
    <>
      <Button onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant="destructive" onClick={onConfirm} disabled={busy}>
        Unlock setting
      </Button>
    </>
  )
  return (
    <Dialog role="alertdialog" title={`Unlock ${label}?`} actions={actions}>
      <p>
        Studio and the MCP can then change this setting in this environment. The value in supatype.config.ts
        stays where it is, and the next config push reconciles this key.
      </p>
      <p>The unlock is recorded in the audit log with your account, the key and the environment.</p>
    </Dialog>
  )
}

function UnlockAction({ label, busy, onUnlock }: { label: string; busy: boolean; onUnlock: () => void }): React.ReactElement {
  const [asking, setAsking] = useState(false)
  const confirm = (): void => {
    setAsking(false)
    onUnlock()
  }
  return (
    <>
      <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setAsking(true)}>
        Unlock
      </Button>
      {asking ? (
        <UnlockPrompt label={label} busy={busy} onConfirm={confirm} onClose={() => setAsking(false)} />
      ) : null}
    </>
  )
}

/** What one row needs to show its source, lock state, owner unlock and validation error. */
export interface SettingRowState {
  entry: SettingEntrySummary
  error: string | null
  canUnlock: boolean
  busy: boolean
  onUnlock: () => void
  /** What an empty list means for this setting, when it is a list of something other than roles. */
  emptyList?: string
}

function SettingNotes({ entry, error, emptyList }: SettingRowState): React.ReactElement {
  return (
    <>
      {error !== null ? <p className="mt-1 text-xs text-destructive-text">{error}</p> : null}
      {entry.locked ? (
        <p className="mt-1 text-xs text-muted-foreground">Read-only while supatype.config.ts sets this key.</p>
      ) : null}
      {entry.unlocked && entry.configValue !== null ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Config file still sets {formatSettingValue(entry.configValue, emptyList)}. The unlocked value wins until the next config push.
        </p>
      ) : null}
    </>
  )
}

function SettingSourceCell({ label, state }: { label: string; state: SettingRowState }): React.ReactElement {
  const { entry, canUnlock, busy, onUnlock } = state
  return (
    <Td className="px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <SettingSourceBadge source={entry.source} />
        {entry.unlocked ? <Badge variant="outline">Unlocked</Badge> : null}
      </div>
      {entry.locked && canUnlock ? (
        <div className="mt-2">
          <UnlockAction label={label} busy={busy} onUnlock={onUnlock} />
        </div>
      ) : null}
      {entry.locked && !canUnlock ? (
        <p className="mt-1 text-xs text-muted-foreground">Only the project owner can unlock it.</p>
      ) : null}
    </Td>
  )
}

interface SettingRowProps {
  label: string
  description?: string
  control: React.ReactNode
  state: SettingRowState
}

/** One setting line: what it is, its control, its source Badge and any unlock or config note. */
export function SettingRow({ label, description, control, state }: SettingRowProps): React.ReactElement {
  return (
    <tr className="border-b border-border last:border-0 align-top">
      <Td className="px-4 py-3">
        <div className="text-sm font-medium text-foreground">{label}</div>
        {description !== undefined ? <div className="mt-0.5 text-xs text-muted-foreground">{description}</div> : null}
      </Td>
      <Td className="min-w-56 px-4 py-3">
        {control}
        <SettingNotes {...state} />
      </Td>
      <SettingSourceCell label={label} state={state} />
    </tr>
  )
}
