import { validateAuthConfigFields as validateFields } from "@supatype/schema-extract/auth-config-validate"
import { warn } from "./ui/messages.js"

/** Throw the first problem with the auth fields, the settings groups and the email secrets, for `self-host`. */
export function validateAuthConfigFields(cfg: Record<string, unknown>, filename: string): void {
  validateFields(cfg, filename, warn)
}
