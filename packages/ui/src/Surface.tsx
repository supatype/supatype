import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

export type SurfaceTone = "plain" | "raised" | "accent"
export type SurfaceEdge = "none" | "top" | "bottom" | "left" | "all"

const TONES: Record<SurfaceTone, string | undefined> = {
  plain: undefined,
  raised: cn(tk.bgSecondary, tk.textForeground),
  accent: tk.bgPrimary,
}

const EDGES: Record<SurfaceEdge, string | undefined> = {
  none: undefined,
  top: "border-t",
  bottom: "border-b",
  left: "border-l",
  all: "border",
}

export interface SurfaceProps extends React.HTMLAttributes<HTMLElement> {
  /** The element drawn. Default "div". */
  as?: "div" | "span"
  /** Its fill: "raised" for a bar or chip, "accent" for a mark. Default "plain": no fill. */
  tone?: SurfaceTone
  /** Which side draws a border, in the border colour. Default "none". */
  edge?: SurfaceEdge
}

/** A box with a fill and a border from the theme, for a toolbar, a header bar, a divider, a chip or a dot. */
export function Surface({ as: Tag = "div", tone = "plain", edge = "none", className, ...props }: SurfaceProps): React.ReactElement {
  return <Tag className={cn(TONES[tone], EDGES[edge], edge !== "none" && tk.borderBorder, className)} {...props} />
}
