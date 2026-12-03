// Allocates 300 MB of JS heap in one call.
export default function hog(): Response {
  const keep: unknown[] = []
  for (let mb = 0; mb < 300; mb += 4) {
    const a = new Array(131072)
    for (let j = 0; j < a.length; j++) a[j] = { j }
    keep.push(a)
  }
  return new Response(`survived with ${keep.length} blocks`)
}
