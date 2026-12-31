import type { RoleRequirement } from "../components/RoleGate.js"

/** What a screen shown in more than one place needs, so each place asks the same. */
export const PROJECT_USERS: RoleRequirement = { needs: "manageUsers", activity: "manage the project's users" }
export const FUNCTIONS: RoleRequirement = { needs: "administer", activity: "manage functions" }
