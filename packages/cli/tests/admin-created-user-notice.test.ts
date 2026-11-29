import { describe, expect, it } from "vitest"
import { createdUserNotice, creatingUserNotice } from "../src/commands/admin.js"

describe("create-user notices", () => {
  it("keep the admin wording for an admin", () => {
    expect(creatingUserNotice("a@example.com", "admin")).toBe("Creating admin user: a@example.com (role: admin)...")
    expect(createdUserNotice("admin")).toBe("Admin user created successfully.")
  })

  it("do not call an editor, developer or viewer an admin", () => {
    for (const role of ["editor", "developer", "viewer"]) {
      expect(creatingUserNotice("a@example.com", role)).toBe(`Creating Studio user: a@example.com (role: ${role})...`)
      expect(createdUserNotice(role)).toBe(`Studio user created with the ${role} role.`)
    }
  })
})
