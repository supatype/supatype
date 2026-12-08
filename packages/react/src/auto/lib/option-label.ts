/** The words an app gives a saved choice, by the value it is saved as. */
export type OptionLabels = Readonly<Record<string, string>>

/**
 * The words shown for a saved choice, never changing what is saved:
 * - the app's own words for that value, when it gave some;
 * - otherwise the value as saved, when it has a capital letter, since whoever wrote it cased it
 *   ("iOS", "FAQs", "USD");
 * - otherwise the value with underscores and hyphens read as spaces and the first letter raised
 *   (`in_progress` reads "In progress").
 *
 * The select input, a list cell and a list filter all read a choice through it, so a value says the
 * same words wherever it is shown.
 */
export function optionLabel(value: string, labels?: OptionLabels | undefined): string {
  const own = labels !== undefined && Object.hasOwn(labels, value) ? labels[value] : undefined
  if (own !== undefined && own !== "") return own
  if (/[A-Z]/.test(value)) return value
  const words = value.replace(/[_-]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
