import { Component, type ReactNode } from "react"
import { Notice } from "./Notice"

/** Shows what broke in place of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  override state: { message: string | null } = { message: null }

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) }
  }

  override render() {
    if (this.state.message === null) return this.props.children
    return <Notice title="Something went wrong">{this.state.message}</Notice>
  }
}
