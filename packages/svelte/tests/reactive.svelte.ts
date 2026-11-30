/** An object whose fields a Svelte component tracks, so a test can change them after mount. */
export function reactive<T extends object>(initial: T): T {
  const state = $state(initial)
  return state
}
