import type { GlobalConfig, ModelConfig } from "../config.js"
import { recordTitleColumn } from "./record-title.js"

/** What Galley needs to know about the thing it edits: a model's record, or a global. */
export interface GalleySubject {
  /** The schema name, under which the sidebar's open sections are remembered. */
  name: string
  /** The singular label, in the title pill and the path along the foot. */
  label: string
  /** The column holding the record's title; absent where there is none to name it by. */
  titleColumn?: string | undefined
  /** The list the back link returns to; absent for a global, which has no list. */
  list?: { to: string; label: string } | undefined
}

/** A record of `model`, with the way back to the model's list. */
export function modelSubject(model: ModelConfig): GalleySubject {
  return {
    name: model.name,
    label: model.label,
    titleColumn: recordTitleColumn(model),
    list: { to: `/models/${model.name}`, label: model.labelPlural },
  }
}

/** A global: one row, so no title to tell it from others and no list to go back to. */
export function globalSubject(global: GlobalConfig): GalleySubject {
  return { name: global.name, label: global.label }
}
