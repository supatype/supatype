import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

/**
 * Joins class names and resolves conflicts: where two classes set the same property, the later one
 * wins, so a `className` a caller passes replaces the built-in class it conflicts with. Every part
 * in this package joins its classes through it.
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
