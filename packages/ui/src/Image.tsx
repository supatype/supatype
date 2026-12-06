import React from "react"
import { cn } from "./cn.js"
import { tk } from "./tokens.js"

/**
 * A picture with a border in the border colour. It loads lazily and decodes off the main thread,
 * since a grid of thumbnails is the usual use; pass `loading` or `decoding` to change either.
 */
export const Image = React.forwardRef<HTMLImageElement, React.ImgHTMLAttributes<HTMLImageElement>>(
  ({ className, alt, ...props }, ref) => (
    <img ref={ref} loading="lazy" decoding="async" alt={alt} className={cn("border", tk.borderBorder, className)} {...props} />
  ),
)
Image.displayName = "Image"
