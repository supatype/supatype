// Never returns: a synchronous infinite loop.
export default function spin(): Response {
  for (;;) { /* burn */ }
}
