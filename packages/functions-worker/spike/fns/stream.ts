// Streams five chunks 50 ms apart, to show whether a streamed body crosses the isolate boundary as a stream.
export default function stream(): Response {
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      await new Promise((r) => setTimeout(r, 50))
      controller.enqueue(new TextEncoder().encode(`chunk ${i}\n`))
      if (++i === 5) controller.close()
    },
  })
  return new Response(body, { headers: { "content-type": "text/plain" } })
}
