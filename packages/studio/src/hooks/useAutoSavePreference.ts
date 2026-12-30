import { useStoredSwitch } from "./useStoredSwitch.js"

/** Whether the editor saves by itself: off until turned on, and remembered in this browser. */
export const useAutoSavePreference = (): [boolean, (on: boolean) => void] => useStoredSwitch("supatype.studio.autoSave")
