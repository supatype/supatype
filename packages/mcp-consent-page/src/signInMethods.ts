/**
 * How a visitor can sign in to this project, read from its own `/auth/v1/settings`: the methods the
 * project has on, not the ones this page happens to know.
 */

export interface SignInMethods {
  /** Email and password. */
  password: boolean
  /** A link emailed to the visitor. Email is one switch on the server, so it follows `password`. */
  magicLink: boolean
  /** The OAuth providers that are on, by the name `/authorize` takes. */
  providers: string[]
}

/** Entries of `external` that are not a "Sign in with" button: email has its own forms. */
const NOT_A_BUTTON = new Set(["email", "phone", "anonymous_users"])

/** What a page offers when the settings cannot be read: the form it always had. */
const PASSWORD_ONLY: SignInMethods = { password: true, magicLink: false, providers: [] }

function externalFrom(settings: unknown): Record<string, unknown> | null {
  if (typeof settings !== "object" || settings === null) return null
  const external: unknown = Reflect.get(settings, "external")
  if (typeof external !== "object" || external === null || Array.isArray(external)) return null
  return Object.fromEntries(Object.entries(external))
}

/** The methods the settings list as on. */
export function signInMethodsFrom(settings: unknown): SignInMethods {
  const external = externalFrom(settings)
  if (external === null) return { ...PASSWORD_ONLY }
  const email = external["email"] === true
  return {
    password: email,
    magicLink: email,
    providers: Object.entries(external)
      .filter(([name, on]) => on === true && !NOT_A_BUTTON.has(name))
      .map(([name]) => name),
  }
}

/** Ask the project, on the page's origin. A refusal or a failure leaves the password form. */
export async function loadSignInMethods(origin: string, fetcher: typeof fetch = fetch): Promise<SignInMethods> {
  try {
    const res = await fetcher(`${origin}/auth/v1/settings`, { credentials: "same-origin", headers: { Accept: "application/json" } })
    if (res.ok) return signInMethodsFrom(await res.json())
  } catch {
    // Falls through to the password form.
  }
  return { ...PASSWORD_ONLY }
}
