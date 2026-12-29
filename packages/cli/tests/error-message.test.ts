import { connect } from "node:net"
import { describe, expect, it } from "vitest"
import { bodyReason, errorMessage, httpFailureText, redact, redactSecrets } from "../src/error-message.js"

/**
 * Local test N4: an error whose message is empty printed as a blank line. Node reports a refused
 * connection to `localhost` as an AggregateError with an empty message, one inner error per address
 * it tried, so `supatype push` printed `[supatype] ` and `admin list-users` printed
 * `Failed to list admin users: ` with nothing after either.
 */

/** A connection error from Node itself, to a port nothing listens on. */
function refusedConnection(host: string): Promise<unknown> {
  return new Promise((resolve) => {
    const socket = connect({ host, port: 1 })
    socket.once("error", resolve)
    socket.once("connect", () => {
      socket.destroy()
      resolve(new Error("something listens on port 1"))
    })
  })
}

/** An errno error as Node builds one, with no message of its own. */
function errnoError(code: string, address: string, port: number): Error {
  return Object.assign(new Error(""), { code, address, port })
}

describe("errorMessage", () => {
  it("keeps an error's own message", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom")
    expect(errorMessage("text")).toBe("text")
  })

  it("names what was refused and where for a real refused connection", async () => {
    const err = await refusedConnection("127.0.0.1")
    expect(errorMessage(err)).toMatch(/connect(ion)? (ECONNREFUSED|refused).*127\.0\.0\.1:1/)
  })

  it("describes an AggregateError with an empty message by its inner errors", () => {
    const err = Object.assign(
      new AggregateError([errnoError("ECONNREFUSED", "::1", 5432), errnoError("ECONNREFUSED", "127.0.0.1", 5432)], ""),
      { code: "ECONNREFUSED" },
    )
    expect(errorMessage(err)).toBe("connection refused at [::1]:5432, 127.0.0.1:5432")
  })

  it("never answers an empty string", async () => {
    expect(errorMessage(await refusedConnection("localhost"))).toMatch(/connection refused at .*:1/)
    expect(errorMessage(Object.assign(new Error(""), { code: "EWHATEVER" }))).toBe("EWHATEVER")
    expect(errorMessage(new Error(""))).toBe("Error")
  })

  it("keeps the inner messages when they say something the codes do not", () => {
    const err = new AggregateError([new Error("first went wrong"), new Error("second went wrong")], "")
    expect(errorMessage(err)).toBe("first went wrong; second went wrong")
  })
})

/**
 * One failure text for every HTTP refusal: the status, then the body's own `message`, else its
 * `error`, else the body as it came. Functions, deploy, plugins and storage each had their own.
 */
describe("httpFailureText", () => {
  it("names the status and the body's message", () => {
    expect(httpFailureText(403, "Forbidden", '{"message":"not allowed","error":"x"}')).toBe("HTTP 403 Forbidden: not allowed")
  })

  it("falls back to the body's error, then to the body itself", () => {
    expect(httpFailureText(400, "", '{"error":"invalid bucket id"}')).toBe("HTTP 400: invalid bucket id")
    expect(httpFailureText(502, "Bad Gateway", "upstream down")).toBe("HTTP 502 Bad Gateway: upstream down")
    expect(httpFailureText(502, "", "")).toBe("HTTP 502, with an empty body")
  })
})

// S-13: a refusal's reason was cut at 300 characters with "...", so the seed refusal for a versioned
// schema ended mid-sentence before saying what to do. A reason the server wrote is quoted whole; a body
// that is not one (an HTML error page) is still cut.
describe("httpFailureText with a long body", () => {
  const reason = `${"This is the whole reason, said in full. ".repeat(20)}and what to do about it.`

  it("quotes the whole reason a JSON body gives", () => {
    const text = httpFailureText(502, "Bad Gateway", JSON.stringify({ message: reason }))
    expect(text).toBe(`HTTP 502 Bad Gateway: ${reason.replace(/\s+/g, " ")}`)
  })

  it("still cuts a body that is not a reason", () => {
    const text = httpFailureText(502, "Bad Gateway", `<html>${"x".repeat(1000)}</html>`)
    expect(text.length).toBeLessThan(400)
    expect(text.endsWith("...")).toBe(true)
  })
})

describe("bodyReason", () => {
  it("is a JSON body's message, else its error, else nothing", () => {
    expect(bodyReason({ message: "m", error: "e" })).toBe("m")
    expect(bodyReason({ error: "e" })).toBe("e")
    expect(bodyReason({ message: "  " })).toBeUndefined()
    expect(bodyReason("text")).toBeUndefined()
  })
})

describe("redacting passwords out of connection strings", () => {
  it("removes a password that itself contains an @", () => {
    const redacted = redact("postgres://user:p@ss-w0rd@db.example.test:5432/app")
    expect(redacted).toBe("postgres://user:***@db.example.test:5432/app")
    expect(redacted).not.toContain("p@ss-w0rd")
  })

  it("removes every password in a line that carries more than one connection string", () => {
    const line = "from postgres://a:secret-one@h1/db to postgres://b:secret-two@h2/db"
    const redacted = redactSecrets(line, [])
    expect(redacted).not.toContain("secret-one")
    expect(redacted).not.toContain("secret-two")
    expect(redacted).toBe("from postgres://a:***@h1/db to postgres://b:***@h2/db")
  })
})
