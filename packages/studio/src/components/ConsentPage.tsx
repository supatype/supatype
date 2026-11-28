import React from "react"
import { Button, Card } from "./ui.js"

/**
 * The frame every consent screen sits in. `fullScreen` (the default) centres it on its own page,
 * as self-host does; a host that already supplies the page around it (Cloud) passes `false`.
 */
export function ConsentPage({ children, fullScreen = true }: { children: React.ReactNode; fullScreen?: boolean }): React.ReactElement {
  const card = <Card className="mx-auto w-full max-w-md space-y-4 p-6">{children}</Card>
  if (!fullScreen) return card
  return <div className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-12">{card}</div>
}

/** A one-line status in the consent frame, such as "Checking this request...". */
export function ConsentNotice({ text, fullScreen }: { text: string; fullScreen?: boolean }): React.ReactElement {
  return (
    <ConsentPage {...(fullScreen !== undefined && { fullScreen })}>
      <p className="text-center text-sm text-muted-foreground">{text}</p>
    </ConsentPage>
  )
}

export interface ConsentRefusedProps {
  message: string
  onRetry(): void
  /** Offered only when the refusal can be about who is signed in; omitted, there is no button. */
  onSignOut?: () => void
  fullScreen?: boolean
}

/** Why a request could not be completed, with Try again and, when the host has one, Sign out. */
export function ConsentRefused({ message, onRetry, onSignOut, fullScreen }: ConsentRefusedProps): React.ReactElement {
  return (
    <ConsentPage {...(fullScreen !== undefined && { fullScreen })}>
      <h1 className="text-lg font-semibold text-foreground">This request cannot be completed</h1>
      <p className="text-sm text-destructive-text" role="alert">
        {message}
      </p>
      <div className="flex gap-2">
        {onSignOut !== undefined && (
          <Button type="button" size="md" className="flex-1 justify-center" onClick={onSignOut}>
            Sign out
          </Button>
        )}
        <Button type="button" variant="primary" size="md" className="flex-1 justify-center" onClick={onRetry}>
          Try again
        </Button>
      </div>
    </ConsentPage>
  )
}

/** The page when its address names no request: nothing to look up, so it says so. */
export function OAuthConsentMissing({ fullScreen }: { fullScreen?: boolean }): React.ReactElement {
  return (
    <ConsentPage {...(fullScreen !== undefined && { fullScreen })}>
      <h1 className="text-lg font-semibold text-foreground">No request to approve</h1>
      <p className="text-sm text-muted-foreground">This page is opened by an application asking to connect. Start the connection from that application.</p>
    </ConsentPage>
  )
}
