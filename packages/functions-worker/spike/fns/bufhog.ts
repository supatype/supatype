// Allocates 300 MB of ArrayBuffers (external memory, outside the V8 heap), 10 MB every 10 ms.
export default async function bufhog(): Promise<Response> {
  const keep: Uint8Array[] = []
  for (let i = 0; i < 30; i++) {
    keep.push(new Uint8Array(10 * 1024 * 1024).fill(1))
    await new Promise((r) => setTimeout(r, 10))
  }
  return new Response(`survived holding ${keep.length * 10} MB`)
}
