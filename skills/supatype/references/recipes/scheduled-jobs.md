# Scheduled jobs

A job calls an edge function on a clock, at most once a minute. In a CLI project declare it in
`supatype.config.ts`; a hosted app builder has its own schedules setting with the same shape. Deploy
the function first.

`schedules.json`:

```json
{ "schedules": { "nightly": { "function": "nightly-tidy", "cron": "0 3 * * *" } } }
```

`every: "15m"` can be used in place of `cron`. A call has a 10 second timeout unless `timeout`
(milliseconds) says otherwise. There is no signed-in user, so without the service role the function can
only do what the anon key may do. Anyone can call the same address, so make it safe to run twice.

`supatype/functions/nightly-tidy/index.ts`:

```ts
export default function nightlyTidy(req: Request): Response {
  if (req.method !== "POST") return Response.json({ message: "Use POST" }, { status: 405 })
  return Response.json({ ok: true })
}
```
