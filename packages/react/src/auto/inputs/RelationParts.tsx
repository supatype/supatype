import React, { useId } from "react"
import { useInputParts } from "./parts.js"
import { cn, tk } from "./style.js"
import { IconCheck, IconChevronDown, IconEye, IconX } from "./icons.js"
import { truncateId, type RelationDisplay, type RelationOption } from "./lib/relation-data.js"
import type { PickerState, RelationOptions, RelationTarget } from "./relation-state.js"
import type { InputClassNames } from "./contract.js"

const ELLIPSIS = "overflow-hidden text-ellipsis whitespace-nowrap leading-tight"

/** A record's label, and the line under it when it has one. */
export function ChipText({ display, loading = false }: { display: RelationDisplay; loading?: boolean }): React.ReactElement {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-px">
      <span className={cn(ELLIPSIS, "text-[0.85rem]", loading ? cn("italic", tk.textMutedForeground) : tk.textForeground)}>
        {loading ? "Loading…" : display.label}
      </span>
      {!loading && display.sublabel && <span className={cn(ELLIPSIS, "text-[0.72rem]", tk.textMutedForeground)}>{display.sublabel}</span>}
    </span>
  )
}

export function RelationChip({ display, loading }: { display: RelationDisplay; loading?: boolean }): React.ReactElement {
  const { Avatar } = useInputParts()
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2">
      <Avatar initials={display.initials} />
      <ChipText display={display} {...(loading !== undefined && { loading })} />
    </span>
  )
}

/**
 * One option in the picker's listbox. Named by its label alone, so a screen reader reads the
 * record's name rather than its avatar initials and truncated key as well.
 */
function RelationOptionRow({ opt, selected, onSelect }: { opt: RelationOption; selected: boolean; onSelect: () => void }): React.ReactElement {
  const { Avatar, ListButton } = useInputParts()
  const labelId = `${useId()}-label`
  return (
    <ListButton role="option" aria-selected={selected} aria-labelledby={labelId} className={cn("px-2 py-1.5 text-[0.8rem]", tk.textForeground, selected && cn("font-normal", tk.bgPrimary10))} onClick={onSelect}>
      <Avatar initials={opt.initials} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span id={labelId} className={ELLIPSIS}>{opt.label}</span>
        {opt.sublabel && <span className={cn(ELLIPSIS, "text-[0.72rem]", tk.textMutedForeground)}>{opt.sublabel}</span>}
      </span>
      <span className={cn("shrink-0 font-mono text-[0.7rem]", tk.textMutedForeground)}>{truncateId(opt.id)}</span>
      {selected && <span className={cn("shrink-0", tk.textPrimaryText)}><IconCheck /></span>}
    </ListButton>
  )
}

/** What is picked and how to change it. */
export interface Selection {
  ids: string[]
  select: (id: string) => void
  remove: (id: string) => void
  view: (id: string) => void
  displayFor: (id: string) => RelationDisplay
  resolving: Set<string>
}

/** What the picker's parts share about the field: its label, target, picks, whether it is read only, and its class names. */
export interface PickerField {
  label: string
  target: RelationTarget
  selection: Selection
  readOnly: boolean
  classNames: InputClassNames | undefined
}

/** The note shown in place of the options: still loading, refused, or empty. */
function OptionsNote({ list, term }: { list: RelationOptions; term: string }): React.ReactElement | null {
  const note = cn("p-2 text-center text-[0.8rem]", tk.textMutedForeground)
  if (list.loading) return <div className={note}>Searching…</div>
  if (list.error !== null) return <div role="alert" className={cn("p-2 text-center text-[0.8rem]", tk.textDestructiveText)}>{list.error}</div>
  if (list.options.length > 0) return null
  return <div className={note}>{term ? `No results for "${term}"` : "No records found"}</div>
}

/** The options, the search above them unless the trigger is the search, and Load more. */
export function RelationDropdown({ field, picker, list, inlineSearch }: { field: PickerField; picker: PickerState; list: RelationOptions; inlineSearch: boolean }): React.ReactElement {
  const { Input, ListButton, Popover } = useInputParts()
  const { label, target, selection } = field
  return (
    <Popover>
      {!inlineSearch && (
        <div className="mb-1.5">
          <Input ref={picker.searchRef} type="search" className={field.classNames?.control} aria-label={`Search ${label}`} placeholder={target.searchPlaceholder} value={picker.term} onChange={(e) => picker.setTerm(e.target.value)} autoComplete="off" />
        </div>
      )}
      <div className="max-h-60 overflow-y-auto">
        {!list.loading && (
          <div role="listbox" aria-label={`${label} options`} aria-multiselectable={target.isMulti || undefined}>
            {list.options.map((opt) => (
              <RelationOptionRow key={opt.id} opt={opt} selected={selection.ids.includes(opt.id)} onSelect={() => selection.select(opt.id)} />
            ))}
          </div>
        )}
        {!list.loading && list.more && <ListButton className="px-2 py-1.5 text-[0.72rem]" onClick={list.loadMore}>Load more</ListButton>}
        <OptionsNote list={list} term={picker.term} />
      </div>
    </Popover>
  )
}

/**
 * View, and unless read only Remove, beside a picked record. A many-relation's tag offers View then
 * Remove; the single picker offers Clear then View, Clear sitting where the value does.
 */
export function PickedActions({ id, field, single }: { id: string; field: PickerField; single: boolean }): React.ReactElement {
  const { IconButton } = useInputParts()
  const { selection, readOnly } = field
  const view = <IconButton label="View record" className={cn("h-6 w-6", field.classNames?.button)} onClick={(e) => { e.stopPropagation(); selection.view(id) }}><IconEye size={12} /></IconButton>
  const remove = readOnly ? null : (
    <IconButton label={single ? "Clear" : "Remove"} className={cn("h-6 w-6", field.classNames?.button)} onClick={(e) => { e.stopPropagation(); selection.remove(id) }}><IconX size={12} /></IconButton>
  )
  return single ? <>{remove}{view}</> : <>{view}{remove}</>
}

/** A many-relation: the picked records as tags, and Add… to open the picker under them. */
export function MultiRelation({ field, picker, list }: { field: PickerField; picker: PickerState; list: RelationOptions }): React.ReactElement {
  const { Button } = useInputParts()
  const { selection, readOnly } = field
  return (
    <>
      <div className="flex min-h-7 flex-wrap items-center gap-1.5">
        {selection.ids.length > 0 ? selection.ids.map((id) => (
          <span key={id} className={cn("inline-flex max-w-80 items-center gap-1.5 rounded-lg border py-1 pl-2 pr-1.5 text-[0.8rem]", tk.borderBorder, tk.bgSecondary, tk.textForeground, field.classNames?.item)}>
            <RelationChip display={selection.displayFor(id)} loading={selection.resolving.has(id)} />
            <PickedActions id={id} field={field} single={false} />
          </span>
        )) : (
          <span className={cn("text-[0.8rem]", tk.textMutedForeground)}>None selected</span>
        )}
      </div>
      {!readOnly && (
        <div className="relative" ref={picker.pickerRef} onKeyDown={picker.onKeyDown}>
          <Button type="button" variant="secondary" size="xs" className={field.classNames?.button} ref={(el: HTMLButtonElement | null) => { picker.triggerRef.current = el }} onClick={() => picker.open ? picker.closePicker() : picker.openPicker()}>
            {picker.open ? "Close" : "Add…"}
          </Button>
          {picker.open && <RelationDropdown field={field} picker={picker} list={list} inlineSearch={false} />}
        </div>
      )}
    </>
  )
}

/** The open single picker's trigger: the search itself, with a button that closes it. */
function OpenTrigger({ field, picker }: { field: PickerField; picker: PickerState }): React.ReactElement {
  const { FieldFrame, IconButton, Input } = useInputParts()
  return (
    <FieldFrame className={cn("min-h-9 py-1 pl-3 pr-2 ring-2", tk.borderRing, tk.ringRing20)}>
      <div className="min-w-0 flex-1">
        <Input ref={picker.searchRef} type="search" className={cn("h-auto border-0 bg-transparent p-0 focus:ring-0", field.classNames?.control)} placeholder={field.target.searchPlaceholder} value={picker.term} onChange={(e) => picker.setTerm(e.target.value)} autoComplete="off" aria-label={field.label} />
      </div>
      <IconButton label="Close" className={cn("h-6 w-6", field.classNames?.button)} onClick={picker.closePicker}><span className="rotate-180"><IconChevronDown size={12} /></span></IconButton>
    </FieldFrame>
  )
}

/** The picked record as a link that views it, or the search prompt while nothing is picked. */
function PickedValue({ target, selection }: { target: RelationTarget; selection: Selection }): React.ReactElement {
  const { TextLink } = useInputParts()
  const picked = selection.ids[0]
  if (!picked) return <span className={cn("flex-1 text-[0.85rem]", tk.textMutedForeground)}>{target.searchPlaceholder}</span>
  return (
    <TextLink tone="muted" title="View record" className={cn("min-w-0 flex-1", tk.textForeground, tk.hoverTextForeground)} onClick={(e) => { e.stopPropagation(); selection.view(picked) }}>
      <RelationChip display={selection.displayFor(picked)} loading={selection.resolving.has(picked)} />
    </TextLink>
  )
}

/** A combobox that opens on a click, Enter or Space, unless read only, when it takes no focus. */
function comboboxProps(picker: PickerState, readOnly: boolean): Pick<React.HTMLAttributes<HTMLDivElement>, "onClick" | "onKeyDown" | "role" | "aria-expanded" | "aria-haspopup" | "tabIndex"> {
  return {
    onClick: () => { if (!readOnly) picker.openPicker() },
    onKeyDown: (e) => {
      if (readOnly || (e.key !== "Enter" && e.key !== " ")) return
      e.preventDefault()
      picker.openPicker()
    },
    role: "combobox",
    "aria-expanded": false,
    "aria-haspopup": "listbox",
    tabIndex: readOnly ? -1 : 0,
  }
}

/** The closed single picker: the picked record (or a prompt), its actions, and a click to open. */
function ClosedTrigger({ field, picker }: { field: PickerField; picker: PickerState }): React.ReactElement {
  const { FieldFrame } = useInputParts()
  const { target, selection, readOnly } = field
  const picked = selection.ids[0]
  return (
    <FieldFrame
      ref={(el: HTMLDivElement | null) => { picker.triggerRef.current = el }}
      className={cn("min-h-9 py-1 pl-3 pr-2", readOnly ? "cursor-default" : "cursor-pointer")}
      {...comboboxProps(picker, readOnly)}
    >
      <PickedValue target={target} selection={selection} />
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {picked && <PickedActions id={picked} field={field} single />}
        {!readOnly && <span className={tk.textMutedForeground}><IconChevronDown size={12} /></span>}
      </div>
    </FieldFrame>
  )
}

/** A single relation: a combobox that shows the picked record and turns into a search when opened. */
export function SingleRelation({ field, picker, list }: { field: PickerField; picker: PickerState; list: RelationOptions }): React.ReactElement {
  return (
    <div className="relative w-full" ref={picker.pickerRef} onKeyDown={picker.onKeyDown}>
      {picker.open && !field.readOnly ? (
        <>
          <OpenTrigger field={field} picker={picker} />
          <RelationDropdown field={field} picker={picker} list={list} inlineSearch />
        </>
      ) : (
        <ClosedTrigger field={field} picker={picker} />
      )}
    </div>
  )
}
