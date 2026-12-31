/** Where the scroll position waits while the page reloads. */
const KEY = "supatype:scroll"
/** How long to keep trying to scroll back, for a page that draws its content after it loads. */
const TRY_EVERY_MS = 100
const TRIES = 30
/** Anything the person does to move about the page means they have their own place now. */
const TAKEN_OVER = ["wheel", "touchstart", "pointerdown", "keydown"] as const

/** Reload the page, remembering where it was scrolled to. */
export function reloadPage(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify([location.href, window.scrollX, window.scrollY]))
  } catch {
    // Storage is blocked: the browser's own scroll restoration is all there is.
  }
  location.reload()
}

/** The place remembered for this address, once. */
function remembered(): { x: number; y: number } | null {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? "null")
    sessionStorage.removeItem(KEY)
    if (!Array.isArray(saved) || saved[0] !== location.href) return null
    return { x: Number(saved[1]), y: Number(saved[2]) }
  } catch {
    return null
  }
}

/** After a reload this bridge asked for, scroll back once the page is tall enough. Returns the way to give up. */
export function restoreScroll(): () => void {
  const at = remembered()
  if (at === null) return () => undefined
  const listening = new AbortController()
  let tries = 0
  const stop = (): void => {
    clearInterval(timer)
    listening.abort()
  }
  const timer = setInterval(() => {
    tries += 1
    if ((window.scrollX === at.x && window.scrollY === at.y) || tries > TRIES) stop()
    else window.scrollTo(at.x, at.y)
  }, TRY_EVERY_MS)
  for (const type of TAKEN_OVER) window.addEventListener(type, stop, { passive: true, signal: listening.signal })
  return stop
}
