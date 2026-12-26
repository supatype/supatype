import { ATTR } from "./markers.js"

/** For each custom element, the attribute you write on it and the data attribute it sets on itself. */
const MARKERS: Record<string, Record<string, string>> = {
  "supatype-blocks": { field: ATTR.blocks },
  "supatype-block": { index: ATTR.block, type: ATTR.blockType },
  "supatype-field": { field: ATTR.field },
}

function markerClass(map: Record<string, string>): CustomElementConstructor {
  return class extends HTMLElement {
    static observedAttributes = Object.keys(map)

    connectedCallback(): void {
      this.style.display = "contents"
      for (const name of Object.keys(map)) this.sync(name)
    }

    attributeChangedCallback(name: string): void {
      this.sync(name)
    }

    private sync(name: string): void {
      const target = map[name]
      const value = this.getAttribute(name)
      if (target === undefined) return
      if (value === null) this.removeAttribute(target)
      else this.setAttribute(target, value)
    }
  }
}

/**
 * Register `<supatype-blocks field>`, `<supatype-block index type>` and `<supatype-field field>`.
 * Each only sets the data attributes the bridge reads and takes no box of its own, so a page that
 * writes the attributes by hand and a page that writes the tags behave the same.
 */
export function defineElements(): void {
  for (const [tag, map] of Object.entries(MARKERS)) {
    if (customElements.get(tag) === undefined) customElements.define(tag, markerClass(map))
  }
}
