import type { RecordRef } from "@supatype/client/bindings"
import type { LiveData } from "./edit-context.js"
import { fieldLocation, storedAt } from "./field-location.js"
import { isObject } from "./objects.js"
import { recordAt, shows } from "./records.js"

/** A localized value holds one entry per language: the shown one, else the default one. */
function inLanguage(value: unknown, { locale, defaultLocale }: LiveData): unknown {
  if (!isObject(value)) return value
  return value[locale ?? defaultLocale ?? ""] ?? value[defaultLocale ?? ""]
}

/**
 * What of the page is being edited: all of it, or with `record` only that record's elements, whose
 * text fields are compared with the live values Studio sends for that record.
 */
export class Scope {
  /** The model name Studio's live values for the record go by, which may not be the one the page marks. */
  private liveModel: string | undefined

  constructor(
    readonly record: RecordRef | null = null,
    private readonly live: () => LiveData | null = () => null,
    /** The elements whose text is kept equal to a live value, which a save therefore does not make stale. */
    private readonly painted: WeakSet<Element> = new WeakSet(),
  ) {
    const now = live()
    if (now !== null) this.owns(now)
  }

  holds(element: Element): boolean {
    if (this.record === null) return true
    const holder = recordAt(element)
    return holder !== null && shows(holder, this.record)
  }

  all(selector: string): Element[] {
    return [...document.querySelectorAll(selector)].filter((element) => this.holds(element))
  }

  /** Whether `live` is about what is being edited. Studio sends another record's values just before it moves editing there. */
  owns(live: LiveData): boolean {
    if (this.record === null) return true
    const id = live.data["id"]
    if (this.record.id !== undefined && id !== undefined && String(id) !== this.record.id) return false
    this.liveModel ??= live.model
    return live.model === this.liveModel
  }

  /** The live text of the value `element` shows: null when it is not text, undefined when there is nothing to compare with. */
  textFor(element: Element): string | null | undefined {
    const live = this.live()
    if (this.record === null || live === null || !this.owns(live)) return undefined
    const at = fieldLocation(element)
    const value = at === null ? undefined : inLanguage(storedAt(live.data, at), live)
    return typeof value === "string" ? value : null
  }

  /** Whether typing in `element` would edit what it shows: in a record, only text shown exactly as it is saved. */
  canType(element: Element): boolean {
    return this.record === null || this.textFor(element)?.trim() === (element.textContent ?? "").trim()
  }

  paintedNow(element: Element): void {
    if (this.record !== null) this.painted.add(element)
  }

  unpainted(element: Element): void {
    this.painted.delete(element)
  }
}
