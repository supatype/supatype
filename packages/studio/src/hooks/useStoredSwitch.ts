import { useState } from "react"

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "on"
  } catch {
    return false
  }
}

function write(key: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(key, "on")
    else window.localStorage.removeItem(key)
  } catch {
    // A private window or blocked storage: the choice holds until the view closes.
  }
}

/** A choice that is off until turned on, and remembered in this browser under `key`. */
export function useStoredSwitch(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => read(key))
  return [on, (next) => { write(key, next); setOn(next) }]
}
