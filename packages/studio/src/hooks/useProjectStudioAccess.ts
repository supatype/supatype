import { useCallback, useEffect, useState } from "react"
import { isArrayOf, isBoolean, isShape, isString, isUnknown, nullable } from "../lib/json.js"
import { membershipRequest, type MembershipInit } from "../lib/membership-request.js"
import { useAdminClient } from "./useAdminClient.js"

/** One organisation member and how far this project narrows their Studio access. */
export interface ProjectStudioMember {
  userId: string
  email: string
  /** Their role in the organisation, which sets the ceiling. */
  orgRole: string
  /** The project's own narrower role for them, or null when the project leaves it alone. */
  projectRole: string | null
  /** What they can actually use in this project, worked out by Cloud. Null: no Studio access. */
  effectiveRole: string | null
}

/** Cloud's answer. `canManage` is whether the caller may change anyone's access here. */
interface StudioAccessBody {
  data: { canManage: boolean; members: ProjectStudioMember[] }
}

const isMember = isShape({
  userId: isString,
  email: isString,
  orgRole: isString,
  projectRole: nullable(isString),
  effectiveRole: nullable(isString),
})

const isStudioAccessBody = isShape({
  data: isShape({ canManage: isBoolean, members: isArrayOf(isMember) }),
})

/**
 * Studio roles from most to least powerful. A project may only lower a member's organisation role,
 * so the choices for a member are the roles after theirs on this ladder.
 */
export const STUDIO_ROLE_LADDER = ["admin", "developer", "editor", "viewer"] as const

export interface UseProjectStudioAccessReturn {
  members: ProjectStudioMember[]
  canManage: boolean
  loading: boolean
  /** Why the last call failed, or null. Kept verbatim: the server explains the refusal. */
  error: string | null
  /** Narrow a member to `role` for this project (PATCH). Resolves true when it was applied. */
  setRole: (userId: string, role: string) => Promise<boolean>
  /** Drop the project's narrowing so the member has their organisation role again (DELETE). */
  clearRole: (userId: string) => Promise<boolean>
}

function failureText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback
}

/**
 * Every organisation member with their role here, from Cloud's `studio-access` route, and the two
 * calls that narrow or restore one member. Cloud is the authority on every refusal: widening,
 * owners and your own row are refused there, and the message is shown as it arrives.
 */
export function useProjectStudioAccess(): UseProjectStudioAccessReturn {
  const client = useAdminClient()
  const [members, setMembers] = useState<ProjectStudioMember[]>([])
  const [canManage, setCanManage] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const body = await membershipRequest(client, "/studio-access", isStudioAccessBody)
        if (cancelled) return
        setMembers(body.data.members)
        setCanManage(body.data.canManage)
        setError(null)
      } catch (err) {
        if (!cancelled) setError(failureText(err, "Could not load Studio access"))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [client, generation])

  // Refetch rather than patch local state: the server decides what was applied.
  const mutate = useCallback(
    async (userId: string, init: MembershipInit): Promise<boolean> => {
      setError(null)
      try {
        await membershipRequest(client, `/studio-members/${encodeURIComponent(userId)}`, isUnknown, init)
        setGeneration((g) => g + 1)
        return true
      } catch (err) {
        setError(failureText(err, "Could not change Studio access"))
        return false
      }
    },
    [client],
  )

  const setRole = useCallback((userId: string, role: string) => mutate(userId, { method: "PATCH", body: { role } }), [mutate])
  const clearRole = useCallback((userId: string) => mutate(userId, { method: "DELETE" }), [mutate])

  return { members, canManage, loading, error, setRole, clearRole }
}
