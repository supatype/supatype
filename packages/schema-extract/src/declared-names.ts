/** What the named declarations on a model (`webhooks`, `emails`) share. */

/** A declaration's name: the admin API and Studio address it by this. */
export const DECLARATION_NAME = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/

interface NamingModel {
  name: string
  annotations?: { platform?: Record<string, unknown> }
}

/** Refuse the same declaration name on two models, as `plural` under the platform `key`. */
export function assertDeclaredNamesAreUnique(models: readonly NamingModel[], key: string, plural: string): void {
  const owner = new Map<string, string>()
  for (const model of models) {
    for (const name of Object.keys(model.annotations?.platform?.[key] ?? {})) {
      const previous = owner.get(name)
      if (previous !== undefined) {
        throw new Error(`${plural} must have unique names across models: "${name}" is declared on both "${previous}" and "${model.name}".`)
      }
      owner.set(name, model.name)
    }
  }
}
