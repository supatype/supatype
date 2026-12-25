import React from "react"
import { Select, Tabs } from "./ui.js"

export interface ModeSwitchProps<T extends string> {
  switcher: { label: string; items: ReadonlyArray<{ id: T; label: string }> }
  value: T
  onChange: (value: T) => void
}

/** A small choice between ways of seeing the same thing: pill tabs, or a select where the bar is narrow. */
export function ModeSwitch<T extends string>({ switcher, value, onChange }: ModeSwitchProps<T>): React.ReactElement {
  const { label, items } = switcher
  const pick = (picked: string): void => {
    const item = items.find(({ id }) => id === picked)
    if (item !== undefined) onChange(item.id)
  }
  return (
    <>
      <div className="hidden md:block">
        <Tabs tabs={{ label, look: "pill", size: "xs", items: [...items] }} value={value} onChange={onChange} />
      </div>
      <Select aria-label={label} className="px-2 py-1 text-xs md:hidden" value={value} onChange={(e) => { pick(e.target.value) }}>
        {items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
      </Select>
    </>
  )
}
