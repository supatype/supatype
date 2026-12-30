import { useAuth } from "@supatype/react"
import { Button } from "@supatype/ui"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "./ui/dropdown-menu"
import { toast } from "./ui/toaster"

export function AccountMenu() {
  const { user, signOut } = useAuth()
  const onSignOut = () => {
    signOut().catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm">Account</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{user?.email ?? "Signed in"}</DropdownMenuLabel>
        <DropdownMenuItem onSelect={onSignOut}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
