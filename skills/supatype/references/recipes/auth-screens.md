# Auth screens

Accounts are built in. Never hash passwords, sign tokens or call `/auth/v1` yourself.

`src/Gate.tsx` (web, inside `SupatypeProvider`):

```tsx
import { useAuth } from "@supatype/react"
import { LoginForm, SignUpForm } from "@supatype/react-auth"
import { useState, type ReactNode } from "react"

export function Gate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const [joining, setJoining] = useState(false)
  if (loading) return <p>Loading</p>
  if (user !== null) return <>{children}</>
  return (
    <>
      {joining ? <SignUpForm /> : <LoginForm />}
      <button type="button" onClick={() => setJoining(!joining)}>{joining ? "Sign in" : "Sign up"}</button>
    </>
  )
}
```

Also exported: `ForgotPasswordForm`, `UpdatePasswordForm`, `MagicLinkForm`, `OAuthButton`, `SSOForm`.
`@supatype/react-native-auth` has `AuthGate`, `LoginForm`, `SignUpForm`, `MagicLinkForm`,
`OAuthButton` and `ResetPassword` for Expo. Sign out with `useAuth().signOut()`.
