import type { ModelDetails } from "@supatype/common/model-details"

/** What a model is called when one record, or many, is named on screen. */
export interface ModelWords {
  one: string
  many: string
}

/**
 * The words for one record and for many of a model. The project's own label when it set one, else
 * the model's name. This is the one place that decides, so a later change to how labels are made is
 * a change here and nowhere else.
 */
export function modelWords(model: ModelDetails): ModelWords {
  return { one: model.label ?? model.name, many: model.labelPlural ?? model.name }
}
