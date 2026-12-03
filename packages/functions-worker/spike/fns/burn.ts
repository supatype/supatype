// Burns 600 ms of CPU per call, so the 2 s budget is crossed on the fourth call.
export default function burn(): Response {
  const end = performance.now() + 600
  let x = 0
  while (performance.now() < end) x++
  return new Response(`burned ${x}`)
}
