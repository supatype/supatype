import { SupatypeProvider } from "@supatype/react"
import { AuthGate, AuthThemeProvider } from "@supatype/react-native-auth"
import { StatusBar } from "expo-status-bar"
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context"
import { AuthScreen } from "./src/AuthScreen"
import { Notice } from "./src/Notice"
import { client } from "./src/client"
import { TasksScreen } from "./src/TasksScreen"
import { useColours, useStyles } from "./src/styles"
import { shape } from "./src/theme"

/** The sign-in forms' own theme, filled from the app's theme file. */
function useAuthTokens() {
  const colours = useColours()
  return {
    colorPrimary: colours["--st-primary"],
    colorDanger: colours["--st-destructive-text"],
    colorText: colours["--st-foreground"],
    colorTextMuted: colours["--st-muted-foreground"],
    colorBackground: colours["--st-background"],
    colorBorder: colours["--st-border"],
    colorSurface: colours["--st-card"],
    borderRadius: shape["--st-radius"],
  }
}

export default function App() {
  const styles = useStyles()
  const tokens = useAuthTokens()
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.screen}>
        <StatusBar style="auto" />
        {client.url === "" || client.anonKey === "" ? (
          <Notice title="Not connected yet" text="Set EXPO_PUBLIC_SUPATYPE_URL and EXPO_PUBLIC_SUPATYPE_ANON_KEY, then restart." />
        ) : (
          <SupatypeProvider client={client}>
            <AuthThemeProvider tokens={tokens}>
              <AuthGate fallback={<AuthScreen />}>
                <TasksScreen />
              </AuthGate>
            </AuthThemeProvider>
          </SupatypeProvider>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  )
}
