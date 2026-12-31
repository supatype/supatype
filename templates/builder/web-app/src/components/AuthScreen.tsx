import { LoginForm, SignUpForm, type AuthFormClassNames } from "@supatype/react-auth"
import { Button, buttonClass, Card } from "@supatype/ui"
import { useState } from "react"

const classNames: AuthFormClassNames = {
  title: "text-xl font-semibold",
  field: "flex flex-col gap-1",
  label: "text-sm font-medium",
  input: "h-10 rounded-lg border border-input bg-background px-3 focus-visible:outline-2 focus-visible:outline-ring",
  submit: buttonClass({}),
  error: "text-sm text-destructive-text",
  message: "text-sm text-muted-foreground",
}

export function AuthScreen({ redirectError }: { redirectError: string | null }) {
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in")
  const signingIn = mode === "sign-in"
  const Form = signingIn ? LoginForm : SignUpForm

  return (
    <main className="mx-auto mt-16 max-w-sm px-6">
      {redirectError !== null && <p role="alert" className="mb-4 text-sm text-destructive-text">{redirectError}</p>}
      <Card>
        <Form className="flex flex-col gap-4" classNames={classNames} />
      </Card>
      <Button variant="ghost" className="mt-4 w-full" onClick={() => setMode(signingIn ? "sign-up" : "sign-in")}>
        {signingIn ? "Need an account? Sign up" : "Have an account? Sign in"}
      </Button>
    </main>
  )
}
