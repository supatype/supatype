import { useAuth } from "@supatype/react"
import { AuthScreen } from "./components/AuthScreen"
import { Notice } from "./components/Notice"
import { TasksScreen } from "./components/TasksScreen"
import { supatype } from "./supatype"

export function App() {
  const { user, loading, error } = useAuth()

  if (supatype.url === "" || supatype.anonKey === "") {
    return <Notice title="Not connected yet">Set VITE_SUPATYPE_URL and VITE_SUPATYPE_ANON_KEY, then restart.</Notice>
  }
  if (loading) return <Notice title="Loading">One moment.</Notice>
  if (user === null) return <AuthScreen redirectError={error?.message ?? null} />
  return <TasksScreen />
}
