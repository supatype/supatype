import type { SupatypeClient } from "@supatype/client"

/** Email and password sign-in against the project's auth, with the captcha token when one was asked for. */
export function signInWithPassword(
  authClient: SupatypeClient,
  email: string,
  password: string,
  captchaToken?: string,
): ReturnType<SupatypeClient["auth"]["signInWithPassword"]> {
  return authClient.auth.signInWithPassword({
    email,
    password,
    ...(captchaToken !== undefined && { options: { captchaToken } }),
  })
}
