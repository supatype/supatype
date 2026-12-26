import React from "react"
import { vi } from "vitest"

/** Components that print their own name, so a rendered tree can be searched by kind. */
function host(name: string) {
  return function Host(props: { children?: React.ReactNode }): React.ReactElement {
    const { children, ...rest } = props
    return React.createElement(name, rest, children)
  }
}

export const View = host("View")
export const Text = host("Text")
export const Image = host("Image")
export const Linking = { openURL: vi.fn<(url: string) => Promise<void>>() }
