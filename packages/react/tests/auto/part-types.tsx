import React from "react"
import type { AutoParts } from "../../src/auto/parts.js"

/**
 * Compile-time checks, run by `typecheck`: a part an input hands a ref to has to be able to take
 * one, so a plain function component is refused for those parts and accepted for the others.
 */

const plain = (): React.ReactElement => <div />

export const refused: Partial<AutoParts> = {
  // @ts-expect-error Input is handed a ref, so a part that cannot take one does not fit
  Input: plain,
  // @ts-expect-error Button is handed a ref
  Button: plain,
  // @ts-expect-error FieldFrame is handed a ref
  FieldFrame: plain,
  // @ts-expect-error FileInput is handed a ref
  FileInput: plain,
}

export const accepted: Partial<AutoParts> = {
  Badge: plain,
  Card: plain,
  Text: plain,
}
