import { LoginForm, SignUpForm } from "@supatype/react-native-auth"
import { useState } from "react"
import { Pressable, ScrollView, Text } from "react-native"
import { useStyles } from "./styles"

export function AuthScreen() {
  const styles = useStyles()
  const [signingIn, setSigningIn] = useState(true)

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {signingIn ? <LoginForm /> : <SignUpForm />}
      <Pressable accessibilityRole="button" onPress={() => setSigningIn(!signingIn)}>
        <Text style={styles.link}>{signingIn ? "Need an account? Sign up" : "Have an account? Sign in"}</Text>
      </Pressable>
    </ScrollView>
  )
}
