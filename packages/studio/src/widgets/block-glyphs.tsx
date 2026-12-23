import React from "react"

/**
 * The two glyphs a block frame needs that components/icons.tsx does not have yet: the plus of an
 * inserter and the grip of a drag handle. Drawn in the same Feather style and stroke weight.
 */

export function IconPlus({ size = 14 }: { size?: number }): React.ReactElement {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
}

export function IconGrip({ size = 14 }: { size?: number }): React.ReactElement {
  return <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="9" cy="6" r="0.5"/><circle cx="15" cy="6" r="0.5"/><circle cx="9" cy="12" r="0.5"/><circle cx="15" cy="12" r="0.5"/><circle cx="9" cy="18" r="0.5"/><circle cx="15" cy="18" r="0.5"/></svg>
}
