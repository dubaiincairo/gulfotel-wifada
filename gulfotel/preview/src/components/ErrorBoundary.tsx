// Preview only: a screen that needs real server data shows the notice, not a crash.
import { Component, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import Notice from "../notice"

class Boundary extends Component<{ children: ReactNode; at: string }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: Error) { console.info("preview: this screen needs the server", e.message) }
  componentDidUpdate(prev: { at: string }) {
    if (prev.at !== this.props.at && this.state.failed) this.setState({ failed: false })
  }
  render() { return this.state.failed ? <Notice /> : this.props.children }
}

export default function ErrorBoundary({ children }: { children: ReactNode }) {
  return <Boundary at={useLocation().pathname}>{children}</Boundary>
}
