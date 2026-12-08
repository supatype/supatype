import React from "react"
import { type FieldInputProps, describedByOf, errorId, inputId } from "./contract.js"
import { cn, useAutoParts } from "../parts.js"
import {
  checkLatLng,
  formatGeoPoint,
  geoPointOf,
  isLatLngDraft,
  toEwkt,
  type CheckedPoint,
  type LatLng,
  type LatLngDraft,
} from "@supatype/common/record-checks"
import { useFieldDraft } from "./hooks/use-field-draft.js"
import { FieldError } from "../field-error.js"
import { FieldHint } from "./field-parts.js"
import { Root } from "../root.js"

/**
 * Editor for a `GeoPoint` field (`geography(Point, 4326)`): a latitude box and a longitude box,
 * each range-checked, because PostGIS would otherwise wrap an out-of-range value round the globe
 * and store a different place without a word. The column's hex EWKB is decoded for display and the
 * edit is written as EWKT; both boxes blank is no point, which clears an optional field.
 *
 * Boxes that do not make a point yet (one blank, or out of range) are handed to the form as typed,
 * `{ lat, lng }` strings, so the save check refuses them rather than the old point being kept.
 */

function draftOf(value: unknown): LatLngDraft {
  const point = geoPointOf(value)
  if (point !== null) return { lat: String(point.lat), lng: String(point.lng) }
  return isLatLngDraft(value) ? { lat: value.lat, lng: value.lng } : { lat: "", lng: "" }
}

function valueOf(draft: LatLngDraft): unknown {
  const checked = checkLatLng(draft.lat, draft.lng)
  if (!checked.ok) return { ...draft }
  return checked.point === null ? null : toEwkt(checked.point)
}

interface GeoPointDraft {
  draft: LatLngDraft
  checked: CheckedPoint
  setLat: (lat: string) => void
  setLng: (lng: string) => void
}

/** The boxes' state, and what each box sets. */
function useGeoPointDraft(value: unknown, onChange: (value: unknown) => void): GeoPointDraft {
  const { draft, update } = useFieldDraft(value, onChange, draftOf)
  const set = (next: LatLngDraft): void => update(next, valueOf(next))
  return {
    draft,
    checked: checkLatLng(draft.lat, draft.lng),
    setLat: (lat: string) => set({ ...draft, lat }),
    setLng: (lng: string) => set({ ...draft, lng }),
  }
}

/** What both boxes share: whether the pair is refused, and what explains it. */
interface CoordinateState {
  invalid: boolean
  describedBy: string | undefined
  readOnly: boolean
  required: boolean
  className: string | undefined
}

interface CoordinateProps {
  box: { id: string; label: string; value: string }
  state: CoordinateState
  onChange: (text: string) => void
}

function Coordinate({ box, state, onChange }: CoordinateProps): React.ReactElement {
  const { Input } = useAutoParts()
  return (
    <div className="min-w-0 flex-1">
      <Input
        id={box.id}
        label={box.label}
        className={state.className}
        value={box.value}
        inputMode="decimal"
        readOnly={state.readOnly}
        required={state.required}
        aria-invalid={state.invalid}
        {...(state.describedBy !== undefined && { "aria-describedby": state.describedBy })}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

export function GeoPointInput(props: FieldInputProps): React.ReactElement {
  const { config, value, onChange, readOnly, className, classNames } = props
  const { draft, checked, setLat, setLng } = useGeoPointDraft(value, onChange)
  const messageId = `${errorId(config)}-geopoint`
  const describedBy = describedByOf(props, checked.ok ? undefined : messageId)
  const state = { invalid: !checked.ok || props.error !== undefined, describedBy, readOnly, required: config.required, className: classNames?.control }

  return (
    <Root className={className} base="flex flex-col">
      <div className="flex gap-2">
        <Coordinate box={{ id: inputId(config), label: "Latitude", value: draft.lat }} state={state} onChange={setLat} />
        <Coordinate box={{ id: `${inputId(config)}-lng`, label: "Longitude", value: draft.lng }} state={state} onChange={setLng} />
      </div>
      {!checked.ok && <FieldError id={messageId} className={classNames?.error}>{checked.message}</FieldError>}
      {checked.ok && checked.point !== null && <FieldHint className={classNames?.hint}>{formatGeoPoint(checked.point)}</FieldHint>}
    </Root>
  )
}
