/**
 * The pictures that ship with the demo, standing in for a storage bucket. Each is a file beside the
 * demo, so the editor, its picker and the sample site page all read them from the demo's own origin.
 */

export const DEMO_BUCKET = "demo"

export interface DemoPicture {
  name: string
  url: string
}

const NAMES = ["galley-editor", "aurora", "workspace", "chart", "team", "dunes"] as const

/** The picture the sample record's image block starts with. */
export const SAMPLE_PICTURE = `${NAMES[0]}.svg`

// Vite reads the static parts of this template and bundles every picture it can name.
export const DEMO_PICTURES: readonly DemoPicture[] = NAMES.map((name) => ({ name: `${name}.svg`, url: new URL(`./assets/${name}.svg`, import.meta.url).href }))

/** Where the picture stored at `path` is served from, or null for a path the demo does not ship. */
export function demoPictureUrl(path: string): string | null {
  return DEMO_PICTURES.find((picture) => picture.name === path)?.url ?? null
}
