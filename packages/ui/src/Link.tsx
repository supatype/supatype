import React from "react"
import { clsx } from "clsx"
import { buttonClass, type ButtonLook } from "./Button.js"

/** Plain anchors: `href` is an address the browser loads. Apps with a router wrap these themselves. */
export interface ButtonLinkProps extends React.AnchorHTMLAttributes<HTMLAnchorElement>, ButtonLook {
  href: string
}

/** A link that reads as a button: it goes somewhere where a Button would act. */
export function ButtonLink({ variant, size, className, ...props }: ButtonLinkProps): React.ReactElement {
  return <a className={buttonClass({ variant, size }, className)} {...props} />
}

export type TextLinkTone = "primary" | "muted"

const TEXT_LINK_TONES: Record<TextLinkTone, string> = {
  primary: "text-purple-600 hover:underline dark:text-purple-400",
  muted: "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100",
}

const TEXT_LINK_BASE =
  "inline-flex items-center gap-1.5 rounded-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-40"

/** A TextLink that goes somewhere: an `<a>` with every anchor attribute. */
export type TextLinkAnchorProps = { href: string } & React.AnchorHTMLAttributes<HTMLAnchorElement>

/** A TextLink that acts on the page: a `<button>` (type="button") with every button attribute. */
export type TextLinkButtonProps = { href?: undefined } & React.ButtonHTMLAttributes<HTMLButtonElement>

export type TextLinkProps = { tone?: TextLinkTone } & (TextLinkAnchorProps | TextLinkButtonProps)

/**
 * Words that read as a link. With `href` it is an anchor and navigates; without, it is a button
 * (type="button") that acts, for an action that reads as a link. `tone` "primary" underlines on
 * hover; "muted" darkens.
 */
export function TextLink({ tone = "primary", className, ...props }: TextLinkProps): React.ReactElement {
  const look = clsx(TEXT_LINK_BASE, TEXT_LINK_TONES[tone], className)
  if (props.href !== undefined) return <a className={look} {...props} />
  return <button type="button" className={look} {...props} />
}
