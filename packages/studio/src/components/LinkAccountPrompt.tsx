import React, { useState } from "react"
import { useStudioCapability } from "../hooks/useStudioCapability.js"
import { useLinkAccount } from "../hooks/useLinkAccount.js"
import { useProjectRowsOnScreen } from "./ElevatedModeBanner.js"
import { ErrorBanner } from "./ErrorBanner.js"
import { SignInMethods, useSignInSession, type SignInActions } from "./SignInMethods.js"
import { Button, Card, Input } from "./ui.js"

/** Reload Studio once linked, so every view reads again as the member. */
function reloadStudio(): void {
  window.location.reload()
}

/**
 * Asks a Cloud member to link their login for this project, where project rows would be.
 *
 * On Cloud a member acts as their linked project user, so the project's own access rules apply to
 * them. A member with no link is refused project data rather than shown everything (RD2), and this
 * is what tells them why, and fixes it. Shown only while a view that puts project rows on screen is
 * mounted (`useShowsProjectRows`), only to a caller acting as themselves, and only where the host
 * reports links at all: an elevated admin sees data regardless, and on self-host the caller already
 * is a project user.
 */
export function LinkAccountPrompt({ onLinked = reloadStudio }: { onLinked?: () => void }): React.ReactElement | null {
  const { mode, identityLink } = useStudioCapability()
  const rowsOnScreen = useProjectRowsOnScreen()
  if (mode !== "self" || identityLink?.linked !== false || !rowsOnScreen) return null
  return <AdminLinkAccountForm onLinked={onLinked} />
}

/** Words the link form shows; each defaults to Studio's own. A host with other wording passes them all. */
export interface LinkAccountCopy {
  heading: string
  description: string
  submitLabel: string
  workingLabel: string
}

const STUDIO_COPY: LinkAccountCopy = {
  heading: "Link your account to see this project's data",
  description:
    "Studio shows you this project's data as its own access rules show it to you. Sign in once with your login for this project, using the same email as your Supatype account.",
  submitLabel: "Link account",
  workingLabel: "Linking…",
}

/**
 * The other ways a project user can sign in, offered under the password form: SAML single sign-on
 * and OAuth providers, in the order and words of Studio's own sign-in. The host starts the sign-in
 * (a provider or SSO sign-in leaves the page) and shows nothing more than the refusal it returns.
 */
export type LinkSignIn = Pick<SignInActions, "methods" | "withProvider" | "withSSO">

export interface LinkAccountFormProps {
  /** Signs in and stores the link. Rejects with the reason it was refused, which the form shows. */
  link: (email: string, password: string) => Promise<void>
  copy?: Partial<LinkAccountCopy>
  /** Adds a Cancel button beside the submit button. */
  onCancel?: () => void
  /** `false` drops the surrounding Card, for a host that already puts the form in one. */
  framed?: boolean
  /** Offers provider and SAML sign-in under the password form. Absent, the form is the password form alone. */
  signIn?: LinkSignIn
}

type LinkState = { status: "idle" | "working" } | { status: "error"; message: string }

function useSubmit(link: LinkAccountFormProps["link"]): [LinkState, (email: string, password: string) => void] {
  const [state, setState] = useState<LinkState>({ status: "idle" })
  const submit = (email: string, password: string): void => {
    setState({ status: "working" })
    link(email, password).then(
      () => setState({ status: "idle" }),
      (err: unknown) => setState({ status: "error", message: err instanceof Error ? err.message : "Your account could not be linked" }),
    )
  }
  return [state, submit]
}

/** The provider buttons and SSO form under the link form's own password form, with their refusal. */
function LinkSignInMethods({ signIn }: { signIn: LinkSignIn }): React.ReactElement {
  const { state, error } = useSignInSession(signIn.methods, null)
  return (
    <>
      <SignInMethods state={state} signIn={signIn} afterForm />
      {error !== null ? <ErrorBanner message={error} /> : null}
    </>
  )
}

/**
 * The sign-in that links an account, with the way it links injected so a host that has no admin
 * client (Cloud's consent page) can supply its own. Studio's own callers use
 * `AdminLinkAccountForm`.
 */
export function LinkAccountForm({ link, copy, onCancel, framed = true, signIn }: LinkAccountFormProps): React.ReactElement {
  const words = { ...STUDIO_COPY, ...copy }
  const [state, submitLink] = useSubmit(link)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const working = state.status === "working"

  function submit(event: React.FormEvent): void {
    event.preventDefault()
    submitLink(email.trim(), password)
  }

  const form = (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-medium text-foreground">{words.heading}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{words.description}</p>
      </div>
      <Input name="email" type="email" autoComplete="username" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required />
      <Input name="password" type="password" autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required />
      {state.status === "error" ? <ErrorBanner message={state.message} /> : null}
      <div className="flex gap-2">
        {onCancel !== undefined && (
          <Button type="button" size="md" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={working}>
          {working ? words.workingLabel : words.submitLabel}
        </Button>
      </div>
    </form>
  )
  const content =
    signIn === undefined ? (
      form
    ) : (
      <div className="flex flex-col gap-3">
        {form}
        <LinkSignInMethods signIn={signIn} />
      </div>
    )
  return framed ? <Card className="mb-4 p-4">{content}</Card> : content
}

/**
 * The link form wired to this Studio's admin client. Also shown under "Send as" when a request
 * builder is set to send as the member and they have no link: Cloud refuses that request until
 * they link one.
 */
export function AdminLinkAccountForm({
  onLinked = reloadStudio,
  heading,
}: {
  onLinked?: () => void
  heading?: string
}): React.ReactElement {
  const link = useLinkAccount(onLinked)
  return <LinkAccountForm link={link} {...(heading !== undefined && { copy: { heading } })} />
}
