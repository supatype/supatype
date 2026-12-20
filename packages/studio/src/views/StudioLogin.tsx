"use client"

import React from "react"
import { SignInMethods, useSignInSession } from "../components/SignInMethods.js"
import type { StudioSignInMethods } from "../lib/studio-sign-in.js"

/** The ways Studio's sign-in page can sign somebody in, and what to say when it opens. */
export interface StudioSignIn {
  /** Which ways to offer: email and password, SAML single sign-on, and OAuth providers by name. */
  methods: StudioSignInMethods
  /** `captchaToken` is the widget's answer, present when the project has captcha on. */
  withPassword(email: string, password: string, captchaToken: string | undefined): Promise<{ error: string | null }>
  withProvider(provider: string): Promise<{ error: string | null }>
  /** Passkey (WebAuthn) sign-in, discoverable by default in the browser's passkey prompt. */
  withPasskey(): Promise<{ error: string | null }>
  /** SAML single sign-on through the provider for the work email's domain. */
  withSSO(email: string, captchaToken: string | undefined): Promise<{ error: string | null }>
  /** A refusal to show when the page opens, such as a provider sign-in the server turned down. */
  initialError: string | null
}

/** What the page says above its forms, when it is not signing somebody in to Studio itself. */
export interface StudioLoginIntro {
  title: string
  description: string
}

export interface StudioLoginProps {
  apiBaseUrl: string
  signIn: StudioSignIn
  /** Replaces the Studio heading, for a sign-in that is on the way to somewhere else. */
  intro?: StudioLoginIntro
}

function LoginHeading({ intro }: { intro: StudioLoginIntro | undefined }): React.ReactElement {
  if (intro !== undefined) {
    return (
      <div className="space-y-1 text-center">
        <h1 className="text-lg font-semibold text-foreground">{intro.title}</h1>
        <p className="text-sm text-muted-foreground">{intro.description}</p>
      </div>
    )
  }
  return (
    <div className="space-y-1 text-center">
      <h1 className="text-lg font-semibold text-foreground">Sign in to Studio</h1>
      <p className="text-sm text-muted-foreground">
        Use an account with a Studio role for this project. Create one with{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">supatype admin create-user</code> or during{" "}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">supatype push</code>.
      </p>
    </div>
  )
}

export function StudioLogin({ apiBaseUrl, signIn, intro }: StudioLoginProps): React.ReactElement {
  const { state, error } = useSignInSession(signIn.methods, signIn.initialError)
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-12">
      <div className="w-full max-w-sm space-y-6">
        <LoginHeading intro={intro} />
        <SignInMethods state={state} signIn={signIn} />
        {error !== null && (
          <p className="text-sm text-destructive-text" role="alert">
            {error}
          </p>
        )}
        <p className="text-center text-xs text-muted-foreground">
          API: <code className="rounded bg-muted px-1 py-0.5">{apiBaseUrl.replace(/\/$/, "")}</code>
        </p>
      </div>
    </div>
  )
}
