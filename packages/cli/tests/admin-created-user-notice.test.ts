import { describe, expect, it } from "vitest"
import { createdUserNotice } from "../src/commands/admin.js"

describe("createdUserNotice", () => {
  it("keeps the admin wording for an admin", () => {
    expect(createdUserNotice("admin")).toBe("Admin user created successfully.")
  })

  it("does not call an editor, developer or viewer an admin", () => {
    for (const role of ["editor", "developer", "viewer"]) {
      const notice = createdUserNotice(role)
      expect(notice).not.toMatch(/admin/i)
      expect(notice).toBe(`Studio user created with the ${role} role.`)
    }
  })
})
