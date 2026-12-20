import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { RealtimeServer } from "../src/server.js"
import { verifyToken } from "../src/auth.js"
import { acceptedSecrets, parseJwtSecrets } from "../src/jwt-secrets.js"
import { ANY_PORT, SECRET, serviceToken, testEnv, userToken } from "./fixtures/socket.js"
import { undeclaredChannels } from "./fixtures/fake-channel-db.js"

// After a rotation JWT_SECRET_PREVIOUS ("<unix expiry>:<secret>") keeps tokens signed with the replaced
// secret valid until the expiry, and refuses them from it. Nothing is ever signed with it.

const OLD = "the-secret-before-the-rotation-0123456789abcdef"
const EXPIRY_S = 2_000_000_000
const spec = `${EXPIRY_S}:${OLD}`
const before = (EXPIRY_S - 60) * 1000
const atExpiry = EXPIRY_S * 1000

describe("parsing the previous secret", () => {
  it("accepts the current secret and then the previous one inside the window", () => {
    expect(acceptedSecrets(parseJwtSecrets(SECRET, spec), before)).toEqual([SECRET, OLD])
  })

  it("accepts only the current secret at the expiry instant and after", () => {
    expect(acceptedSecrets(parseJwtSecrets(SECRET, spec), atExpiry)).toEqual([SECRET])
  })

  it("ignores a value that does not parse", () => {
    for (const bad of ["", "old", "abc:old", "123:", ":old", undefined]) {
      expect(acceptedSecrets(parseJwtSecrets(SECRET, bad), 0)).toEqual([SECRET])
    }
  })

  it("accepts nothing without a current secret", () => {
    expect(acceptedSecrets(parseJwtSecrets("", spec), before)).toEqual([])
  })
})

describe("verifyToken across a rotation", () => {
  const secrets = parseJwtSecrets(SECRET, spec)

  it("accepts a token signed with the replaced secret inside the window", () => {
    expect(verifyToken(userToken("alice", OLD), secrets, before)?.sub).toBe("alice")
  })

  it("refuses it once the window has closed", () => {
    expect(verifyToken(userToken("alice", OLD), secrets, atExpiry)).toBeNull()
  })

  it("keeps accepting a token signed with the current secret after the window", () => {
    expect(verifyToken(userToken("alice"), secrets, atExpiry)?.sub).toBe("alice")
  })

  it("still refuses a token signed with neither", () => {
    expect(verifyToken(userToken("alice", "someone-elses-secret"), secrets, before)).toBeNull()
  })
})

describe("the admin API across a rotation", () => {
  let server: RealtimeServer
  let adminPort = 0
  const status = async (token: string): Promise<number> =>
    (await fetch(`http://127.0.0.1:${adminPort}/admin/v1/channels`, { headers: { Authorization: `Bearer ${token}` } })).status

  const start = async (previous: string): Promise<void> => {
    server = new RealtimeServer(testEnv(ANY_PORT, { adminPort: ANY_PORT, jwtSecretPrevious: previous }), { channelDb: undeclaredChannels() })
    await server.start()
    adminPort = server.adminPort ?? 0
  }

  describe("with a window still open", () => {
    beforeAll(async () => start(`${Math.floor(Date.now() / 1000) + 3600}:${OLD}`))
    afterAll(async () => server.stop())

    it("answers a service-role token signed with the replaced secret", async () => {
      expect(await status(serviceToken(OLD))).toBe(200)
    })
  })

  describe("with the window closed", () => {
    beforeAll(async () => start(`${Math.floor(Date.now() / 1000) - 1}:${OLD}`))
    afterAll(async () => server.stop())

    it("refuses a service-role token signed with the replaced secret", async () => {
      expect(await status(serviceToken(OLD))).toBe(401)
    })

    it("still answers one signed with the current secret", async () => {
      expect(await status(serviceToken())).toBe(200)
    })
  })
})
