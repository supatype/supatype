/**
 * Methods an installed feature package adds to the client, such as `supatype.stripe`. The generated
 * client imports the package's `client` module, which registers them before an app calls `createClient`.
 */
import type { FunctionsClient } from "./index.js"

/** Augmented by each feature package: `interface SupatypeExtensions { stripe: StripeClient }`. */
export interface SupatypeExtensions {}

/** What a feature package's methods may use of the client they are on. */
export interface ExtensionHost {
  functions: FunctionsClient
}

const registered = new Map<string, (client: ExtensionHost) => unknown>()

/** Adds `name` to every client made from now on. Registering a name again replaces it. */
export function registerClientExtension<K extends keyof SupatypeExtensions & string>(
  name: K,
  make: (client: ExtensionHost) => SupatypeExtensions[K],
): void {
  registered.set(name, make)
}

/** Puts every registered extension on `client`, each made when it is first used. */
export function addExtensions<T extends ExtensionHost>(client: T): asserts client is T & SupatypeExtensions {
  for (const [name, make] of registered) {
    let made: unknown
    Object.defineProperty(client, name, { configurable: true, enumerable: true, get: () => (made ??= make(client)) })
  }
}
