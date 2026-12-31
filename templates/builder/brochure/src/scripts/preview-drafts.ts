/**
 * In the app builder's preview the dev server renders what is published. This reads the pages again in the
 * browser, where the preview asks the drafts for them: the open page is painted with its newest
 * words, and a page not yet published joins the menu. A published build has none of this.
 */
import { supatype } from "../lib/client"
import type { SitePage } from "../lib/pages"

type Paint = (live: { model: string; data: Record<string, unknown> }) => void

/** The record the open page shows, or on `/preview/?page=<id>` the one asked for, marked so that it can be edited. */
function openPage(): string | null {
  const list = document.querySelector('[data-supatype-blocks="body"]')
  if (list === null) return null
  const asked = location.pathname.startsWith("/preview") ? new URLSearchParams(location.search).get("page") : null
  if (asked === null) return list.getAttribute("data-supatype-record")
  list.setAttribute("data-supatype-model", "Page")
  list.setAttribute("data-supatype-record", asked)
  return asked
}

/** The menu's titles as they are now, with a link for each page it does not have yet. */
function showMenu(pages: readonly Pick<SitePage, "id" | "title">[], open: string | null): void {
  const menu = document.querySelector("header nav")
  if (menu === null) return
  for (const page of pages) {
    const published = menu.querySelector(`a[data-page="${CSS.escape(page.id ?? "")}"]`)
    if (published !== null) {
      published.textContent = page.title
      continue
    }
    const link = document.createElement("a")
    link.href = `/preview/?page=${encodeURIComponent(page.id ?? "")}`
    link.textContent = page.title
    if (page.id === open) link.setAttribute("aria-current", "page")
    menu.append(link)
  }
}

export async function showDrafts(paint: Paint): Promise<void> {
  if (supatype === null) return
  // What Studio sends while the page is read is newer than what the read brings back.
  const sent = new AbortController()
  document.addEventListener("supatype:live", () => sent.abort(), { once: true })
  const { data, error } = await supatype.from("page").select().order("navOrder", { ascending: true })
  if (error !== null || data === null) return
  const open = openPage()
  const page = data.find((entry) => entry.id === open)
  if (page !== undefined && !sent.signal.aborted) paint({ model: "Page", data: { ...page } })
  showMenu(data, open)
}
