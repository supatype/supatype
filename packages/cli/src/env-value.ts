/**
 * What an env file can hold in a value: one line of text. A carriage return or line feed ends the
 * line, so the text after it is read as an assignment of its own; the server then refuses to start
 * and logs that text, which was a password in manual test #37. The other control characters and
 * Unicode's line and paragraph separators have no place in a value either.
 */
const CONTROL_CHARACTER = /[\p{Cc}\p{Zl}\p{Zp}]/u

/**
 * Shapes a raw `KEY=value` line cannot carry without a dotenv reader changing the line's
 * structure:
 * - a quote after optional leading whitespace opens a quoted value in godotenv and Compose, and
 *   text after its closing quote on the same line is read as the next assignment;
 * - leading and trailing whitespace is trimmed by every reader;
 * - whitespace before `#` starts an inline comment in every reader, and with more than one `#` the
 *   readers disagree on which one wins.
 * A trailing backslash, a `#` not preceded by whitespace, and quotes inside a value stay literal in
 * all of them.
 */
const UNSAFE_VALUE = /^(?:\s*['"]|\s)|\s#|\s$/u

/** Whether `value` holds a line break or any other control character. */
export function hasControlCharacter(value: string): boolean {
  return CONTROL_CHARACTER.test(value)
}

/**
 * Whether a raw `KEY=value` line would have its value boundary changed, or split into another
 * assignment, by godotenv, Compose or the CLI.
 */
export function hasUnsafeEnvValue(value: string): boolean {
  return CONTROL_CHARACTER.test(value) || UNSAFE_VALUE.test(value)
}

/**
 * A value an env file writer refused. The message names the key and the file, never the value,
 * which is as likely as not a secret and would otherwise be printed in a terminal or a CI log.
 */
export class EnvValueError extends Error {
  override readonly name = "EnvValueError"

  constructor(readonly key: string, readonly file: string) {
    super(
      `Refused to write ${key} to ${file}: its value has a line break, a control character, ` +
        `leading or trailing whitespace, a leading quote, or whitespace before a #, which .env ` +
        `readers would reinterpret or split into another assignment. Nothing was written. ` +
        `Set ${key} to a plain single-line value.`,
    )
  }
}

/** Throws {@link EnvValueError} for the first of `values` that cannot be written safely to `file`. */
export function assertEnvValues(values: Readonly<Record<string, string>>, file: string): void {
  for (const [key, value] of Object.entries(values)) {
    if (hasUnsafeEnvValue(value)) throw new EnvValueError(key, file)
  }
}
