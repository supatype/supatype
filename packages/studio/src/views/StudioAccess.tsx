import React from "react"
import { Badge, Select, TableCard, Td, Th, tableRowClass } from "../components/ui.js"
import { EmptyState } from "../components/EmptyState.js"
import { ErrorBanner } from "../components/ErrorBanner.js"
import { useStudioCapability } from "../hooks/useStudioCapability.js"
import {
  STUDIO_ROLE_LADDER,
  useProjectStudioAccess,
  type ProjectStudioMember,
  type UseProjectStudioAccessReturn,
} from "../hooks/useProjectStudioAccess.js"

/** The value of the picker's "no narrowing" choice. */
const SAME_AS_ORG = ""

/** Roles a project may narrow a member to: those below their organisation role on the ladder. */
export function rolesBelow(orgRole: string): string[] {
  const at = STUDIO_ROLE_LADDER.findIndex((role) => role === orgRole)
  return at < 0 ? [] : STUDIO_ROLE_LADDER.slice(at + 1)
}

/** Why a row has no picker, or null when it may have one. */
function fixedAccess(member: ProjectStudioMember, currentUserId: string | null): React.ReactElement | null {
  if (member.orgRole === "billing") return <span className="text-xs text-muted-foreground">No Studio access</span>
  if (member.orgRole === "owner") return <Badge variant="indigo">owner</Badge>
  if (rolesBelow(member.orgRole).length === 0) return <RoleBadge member={member} />
  if (currentUserId !== null && member.userId === currentUserId) return <RoleBadge member={member} />
  return null
}

function RoleBadge({ member }: { member: ProjectStudioMember }): React.ReactElement {
  const role = member.effectiveRole
  return role === null ? <span className="text-xs text-muted-foreground">No Studio access</span> : <Badge variant="indigo">{role}</Badge>
}

function AccessPicker({ member, access }: { member: ProjectStudioMember; access: UseProjectStudioAccessReturn }): React.ReactElement {
  const onChange = (e: React.ChangeEvent<HTMLSelectElement>): void => {
    const next = e.target.value
    void (next === SAME_AS_ORG ? access.clearRole(member.userId) : access.setRole(member.userId, next))
  }
  return (
    <Select className="w-[170px]" aria-label={`Studio access for ${member.email}`} value={member.projectRole ?? SAME_AS_ORG} onChange={onChange}>
      <option value={SAME_AS_ORG}>Same as org role</option>
      {rolesBelow(member.orgRole).map((role) => (
        <option key={role} value={role}>{role}</option>
      ))}
    </Select>
  )
}

function MemberRow({ member, access, currentUserId }: { member: ProjectStudioMember; access: UseProjectStudioAccessReturn; currentUserId: string | null }): React.ReactElement {
  const fixed = access.canManage ? fixedAccess(member, currentUserId) : <RoleBadge member={member} />
  return (
    <tr className={tableRowClass(false)}>
      <Td className="font-medium [overflow-wrap:anywhere]">{member.email}</Td>
      <Td><Badge variant="outline">{member.orgRole}</Badge></Td>
      <Td>{fixed ?? <AccessPicker member={member} access={access} />}</Td>
    </tr>
  )
}

/**
 * Who may use Studio in this project, for Supatype Cloud. Access comes from each person's role in
 * the organisation; this list only lowers it for this project. The app's own users are not here:
 * they are not organisation members and Cloud has no Studio access to give them.
 */
export function StudioAccess(): React.ReactElement {
  const access = useProjectStudioAccess()
  const currentUserId = useStudioCapability().userId

  if (access.loading) return <p className="text-xs text-muted-foreground">Loading Studio access...</p>
  if (access.members.length === 0 && access.error !== null) return <ErrorBanner message={access.error} />

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground max-w-[640px]">
        Studio access comes from each member&apos;s role in the organisation. Here you can lower it for this project only.
      </p>
      {access.error !== null ? <ErrorBanner message={access.error} /> : null}
      {access.members.length === 0 ? (
        <EmptyState title="No members" description="This organisation has no members to show." />
      ) : (
        <TableCard head={<><Th>Member</Th><Th>Org role</Th><Th>Access in this project</Th></>}>
          {access.members.map((m) => <MemberRow key={m.userId} member={m} access={access} currentUserId={currentUserId} />)}
        </TableCard>
      )}
    </div>
  )
}
