/** `90` seconds as `1m 30s`, `93784` as `1d 2h`: two units at most. */
export function formatElapsed(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const units: Array<[string, number]> = [["d", 86_400], ["h", 3_600], ["m", 60], ["s", 1]]
  const parts: string[] = []
  let rest = total
  for (const [name, size] of units) {
    const count = Math.floor(rest / size)
    if (count > 0 || (name === "s" && parts.length === 0)) parts.push(`${count}${name}`)
    rest -= count * size
    if (parts.length === 2) break
  }
  return parts.join(" ")
}
