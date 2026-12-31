const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)
}

/** A link somebody typed: only web, mail, phone and same-site addresses, so it can never run script. */
export function safeHref(value: string): string {
  return /^(https?:|mailto:|tel:|#|\/(?!\/))/i.test(value) ? value : "#"
}

/** An element whose plain text Galley can edit in place. No inner whitespace, so `:empty` can hide it. */
export function field(tag: string, name: string, text: string, attributes = ""): string {
  return `<${tag} data-supatype-field="${name}"${attributes}>${escapeHtml(text)}</${tag}>`
}
