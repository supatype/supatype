import React from "react"
import { Checkbox, Switch } from "./ui.js"
import { isConsentChoiceValid, type GrantScope } from "../lib/mcp-grant-scope.js"

export interface ConsentOrg {
  id: string
  name: string
}

export interface ConsentOrgPickerProps {
  organisations: readonly ConsentOrg[]
  value: GrantScope
  onChange(next: GrantScope): void
  /** Whether the grant can ever change data. When false the Read only switch is not shown. Defaults to true. */
  offersWrite?: boolean
}

function toggled(orgIds: readonly string[], id: string, on: boolean): string[] {
  return on ? [...orgIds, id] : orgIds.filter((existing) => existing !== id)
}

/**
 * Which organisations a grant covers, and whether it may change data. Controlled: the host holds the
 * value and hands the card `{ node, valid: isConsentChoiceValid(value) }`, which disables Approve while
 * the choice is not valid. There is no "all
 * organisations" choice, so a grant never widens to one the person has not seen.
 */
export function ConsentOrgPicker({ organisations, value, onChange, offersWrite = true }: ConsentOrgPickerProps): React.ReactElement {
  const invalid = !isConsentChoiceValid(value)
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium text-foreground">Organisations it can use</p>
      <ul role="group" aria-label="Organisations" className="space-y-2">
        {organisations.map((org) => (
          <li key={org.id}>
            <Checkbox
              label={org.name}
              checked={value.orgIds.includes(org.id)}
              onChange={(event) => onChange({ ...value, orgIds: toggled(value.orgIds, org.id, event.target.checked) })}
            />
          </li>
        ))}
      </ul>
      {invalid && (
        <p className="text-sm text-destructive-text" role="alert">
          Choose at least one organisation.
        </p>
      )}
      {offersWrite && (
        <div className="flex items-center gap-2">
          <Switch label="Read only" checked={value.readOnly} onChange={(readOnly) => onChange({ ...value, readOnly })} />
          <span className="text-sm text-muted-foreground">It can look but not change anything.</span>
        </div>
      )}
    </div>
  )
}
