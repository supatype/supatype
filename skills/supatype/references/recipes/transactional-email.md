# Sending email

Sign-up and password emails are built in. Your own messages go through an email provider from a
function. Ask the person to set `RESEND_API_KEY`. Fix the recipient and wording on the server, or
anyone can use your function to send mail.

`supatype/functions/contact/index.ts`:

```ts
interface Context {
  env: Record<string, string | undefined>
}

export default async function contact(req: Request, ctx: Context): Promise<Response> {
  const key = ctx.env["RESEND_API_KEY"]
  const owner = ctx.env["CONTACT_ADDRESS"]
  if (key === undefined || owner === undefined) return Response.json({ message: "Email is not set up" }, { status: 500 })
  const input: unknown = await req.json()
  const message = typeof input === "object" && input !== null && "message" in input ? String(input.message).slice(0, 2000) : ""
  if (message.trim() === "") return Response.json({ message: "Write a message first" }, { status: 400 })
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from: "onboarding@resend.dev", to: owner, subject: "Message from your site", text: message }),
  })
  return res.ok ? Response.json({ sent: true }) : Response.json({ message: "Could not send" }, { status: 502 })
}
```
