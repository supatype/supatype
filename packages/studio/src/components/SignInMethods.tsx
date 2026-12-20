"use client"

import React, { useCallback, useState } from "react"
import type { CaptchaSettings } from "../lib/captcha.js"
import { providerLabel, type StudioSignInMethods } from "../lib/studio-sign-in.js"
import { CaptchaWidget } from "./CaptchaWidget.js"
import { Button, Input } from "./ui.js"

/** The ways a sign-in surface can sign somebody in, and which of them the project offers. */
export interface SignInActions {
  /** Which ways to offer: email and password, SAML single sign-on, and OAuth providers by name. */
  methods: StudioSignInMethods
  /**
   * Email and password. Left out by a surface that has its own password form, such as the link
   * form: the shared component then draws only SAML and the providers.
   */
  withPassword?(email: string, password: string, captchaToken: string | undefined): Promise<{ error: string | null }>
  withProvider(provider: string): Promise<{ error: string | null }>
  /** Passkey (WebAuthn) sign-in, discoverable by default in the browser's passkey prompt. */
  withPasskey?(): Promise<{ error: string | null }>
  /** SAML single sign-on through the provider for the work email's domain. */
  withSSO(email: string, captchaToken: string | undefined): Promise<{ error: string | null }>
}

export type Attempt = (run: () => Promise<{ error: string | null }>) => Promise<void>

/** One sign-in at a time, and the refusal from the last one (or the page's opening one). */
export function useAttempt(initialError: string | null): { error: string | null; busy: boolean; attempt: Attempt } {
  // Undefined until somebody tries, so a refusal that arrives after the first paint still shows.
  const [error, setError] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const attempt: Attempt = async (run) => {
    setError(null)
    setBusy(true)
    try {
      setError((await run()).error)
    } finally {
      setBusy(false)
    }
  }
  return { error: error === undefined ? initialError : error, busy, attempt }
}

type FieldProps = { id: string; label: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "className">

function Field({ id, label, ...input }: FieldProps): React.ReactElement {
  return (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <Input id={id} required {...input} />
    </div>
  )
}

/** The captcha widget's answer. An answer is good for one request, so a request spends it. */
export interface CaptchaAnswer {
  settings: CaptchaSettings
  /** Null until the widget has answered, and again once it has expired or been spent. */
  token: string | null
  /** Changes when the widget is to be drawn afresh. */
  round: number
  onToken(token: string | null): void
  spend(): void
}

/** The page's captcha answer, or null when the project has no captcha. */
export function useCaptchaAnswer(settings: CaptchaSettings | null): CaptchaAnswer | null {
  const [token, setToken] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  const spend = useCallback(() => {
    setToken(null)
    setRound((r) => r + 1)
  }, [])
  return settings === null ? null : { settings, token, round, onToken: setToken, spend }
}

/** What each way of signing in shares: whether a sign-in is running, and how to start one. */
export interface AttemptState {
  busy: boolean
  attempt: Attempt
  captcha: CaptchaAnswer | null
}

/** True while the project's captcha has not been answered: the server would refuse the request. */
function awaitingCaptcha(state: AttemptState): boolean {
  return state.captcha !== null && state.captcha.token === null
}

/** An attempt that carries the captcha answer and spends it, whatever the server said. */
async function attemptWithCaptcha(state: AttemptState, run: (captchaToken: string | undefined) => Promise<{ error: string | null }>): Promise<void> {
  const token = state.captcha?.token ?? undefined
  await state.attempt(() => run(token))
  state.captcha?.spend()
}

/** The attempt state a surface hands to `SignInMethods`, with the refusal from the last attempt. */
export interface SignInSession {
  state: AttemptState
  error: string | null
}

/** One sign-in at a time and the project's captcha answer: what `SignInMethods` needs from its host. */
export function useSignInSession(methods: StudioSignInMethods, initialError: string | null): SignInSession {
  const { error, busy, attempt } = useAttempt(initialError)
  const captcha = useCaptchaAnswer(methods.captcha)
  return { state: { busy, attempt, captcha }, error }
}

/** A part of the page that starts sign-ins: the shared attempt state and the page's ways in. */
interface AttemptProps {
  state: AttemptState
  signIn: SignInActions
}

function PasswordForm({ state, withPassword }: { state: AttemptState; withPassword: NonNullable<SignInActions["withPassword"]> }): React.ReactElement {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    void attemptWithCaptcha(state, (captchaToken) => withPassword(email.trim(), password, captchaToken))
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field id="studio-login-email" label="Email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <Field id="studio-login-password" label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit" variant="primary" size="md" disabled={state.busy || awaitingCaptcha(state)} className="w-full justify-center">
        {state.busy ? "Signing in..." : "Sign in"}
      </Button>
    </form>
  )
}

/** SAML single sign-on: the work email's domain finds the identity provider. */
function SsoForm({ state, withSSO, primary }: { state: AttemptState; withSSO: SignInActions["withSSO"]; primary: boolean }): React.ReactElement {
  const [email, setEmail] = useState("")
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    void attemptWithCaptcha(state, (captchaToken) => withSSO(email.trim(), captchaToken))
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field id="studio-login-sso-email" label="Work email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
      <Button type="submit" variant={primary ? "primary" : "secondary"} size="md" disabled={state.busy || awaitingCaptcha(state)} className="w-full justify-center">
        Sign in with SSO
      </Button>
    </form>
  )
}

function PasskeyButton({ state, withPasskey }: { state: AttemptState; withPasskey: NonNullable<SignInActions["withPasskey"]> }): React.ReactElement {
  return (
    <Button
      type="button"
      size="md"
      disabled={state.busy}
      className="w-full justify-center"
      onClick={() => void state.attempt(() => withPasskey())}
    >
      Sign in with a passkey
    </Button>
  )
}

function ProviderButtons({ state, signIn }: AttemptProps): React.ReactElement {
  return (
    <div className="space-y-2">
      {signIn.methods.providers.map((provider) => (
        <Button
          key={provider}
          type="button"
          size="md"
          disabled={state.busy}
          className="w-full justify-center"
          onClick={() => void state.attempt(() => signIn.withProvider(provider))}
        >
          {`Continue with ${providerLabel(provider)}`}
        </Button>
      ))}
    </div>
  )
}

/** Props for `SignInMethods`. */
export interface SignInMethodsProps extends AttemptProps {
  /** True when a form of the host's own sits above, so the first section here follows an "or". */
  afterForm?: boolean
}

/** The sections to draw: the password form only where the host gave a way to use it. */
function methodSections({ state, signIn }: AttemptProps): React.ReactElement[] {
  const { password, passkeys, sso, providers } = signIn.methods
  const { withPassword, withPasskey } = signIn
  return [
    password && withPassword !== undefined && <PasswordForm key="password" state={state} withPassword={withPassword} />,
    passkeys && withPasskey !== undefined && <PasskeyButton key="passkey" state={state} withPasskey={withPasskey} />,
    sso && <SsoForm key="sso" state={state} withSSO={signIn.withSSO} primary={!password} />,
    providers.length > 0 && <ProviderButtons key="providers" state={state} signIn={signIn} />,
  ].filter((section): section is React.ReactElement => section !== false)
}

/**
 * Each way the project offers, with "or" between them. Email and password go when the project turns
 * email sign-in off (N-FF3), since the server would refuse them; SSO and OAuth stay. Shared by
 * Studio's sign-in page and the link form, which draws only SAML and the providers under its own
 * password form (`afterForm`, no `withPassword`).
 */
export function SignInMethods({ state, signIn, afterForm = false }: SignInMethodsProps): React.ReactElement | null {
  const sections = methodSections({ state, signIn })
  if (sections.length === 0) {
    if (afterForm) return null
    return <p className="text-center text-sm text-muted-foreground">This project has no sign-in method Studio can offer.</p>
  }
  const { captcha } = state
  const { password, sso } = signIn.methods
  const captchaApplies = (password && signIn.withPassword !== undefined) || sso
  return (
    <>
      {/* One widget for the page: the server checks the password and SSO forms, not OAuth. */}
      {captcha !== null && captchaApplies && <CaptchaWidget captcha={captcha.settings} round={captcha.round} onToken={captcha.onToken} />}
      {sections.map((section, i) => (
        <React.Fragment key={section.key}>
          {(i > 0 || afterForm) && <p className="text-center text-xs text-muted-foreground">or</p>}
          {section}
        </React.Fragment>
      ))}
    </>
  )
}
