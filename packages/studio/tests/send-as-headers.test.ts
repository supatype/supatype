import { describe, expect, it } from "vitest"
import { sendAsHeaders } from "../src/lib/send-as.js"

const ACTING = "X-Supatype-Acting-Mode"

describe("sendAsHeaders", () => {
  it("sends Me as the signed-in user acting as themselves", () => {
    expect(sendAsHeaders("me", "signed", "pasted")).toEqual({ Authorization: "Bearer signed", [ACTING]: "self" })
  })

  it("sends Anonymous with the signed-in bearer asking to act as anon", () => {
    expect(sendAsHeaders("anon", "signed", "pasted")).toEqual({ Authorization: "Bearer signed", [ACTING]: "anon" })
  })

  it("sends Service role with the signed-in bearer asking to act as elevated", () => {
    expect(sendAsHeaders("service", "signed", "pasted")).toEqual({ Authorization: "Bearer signed", [ACTING]: "elevated" })
  })

  it("sends a pasted token acting as self, so it meets the app's row rules like that user would", () => {
    expect(sendAsHeaders("token", "signed", "  pasted  ")).toEqual({ Authorization: "Bearer pasted", [ACTING]: "self" })
  })

  it("still asks to act as self when the pasted token is empty", () => {
    expect(sendAsHeaders("token", "signed", "   ")[ACTING]).toBe("self")
  })
})
