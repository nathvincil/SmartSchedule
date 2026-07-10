import { Component, type ErrorInfo, type ReactNode } from "react";
import { PrimaryButton } from "./ui";
import { reportClientError } from "../lib/clientError";

type Props = { children: ReactNode; label?: string };
type State = { error: Error | null };

/** Catches render errors so a blank/black screen becomes a recoverable message. */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[ErrorBoundary]", this.props.label || "app", error, info.componentStack);
    reportClientError({
      message: error.message || String(error),
      stack: error.stack,
      componentStack: info.componentStack || "",
      label: this.props.label,
    });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="px-6 py-10 text-center" style={{ minHeight: "60dvh" }}>
        <div className="text-[20px] font-bold mb-2">Something went wrong</div>
        <p className="text-[13px] mb-6 leading-relaxed" style={{ color: "var(--text-dim)" }}>
          Fasti hit an unexpected error while loading this screen. You can try again — your schedule is still saved.
        </p>
        {this.state.error?.message && (
          <p className="text-[11px] mb-6 font-mono leading-relaxed break-words" style={{ color: "var(--text-dim)", opacity: 0.7 }}>
            {this.state.error.message.includes("185") || this.state.error.message.includes("Maximum update depth")
              ? "Too many re-renders (usually a temporary loop). Try again — if it keeps happening, force-quit and reopen the app."
              : this.state.error.message}
          </p>
        )}
        <PrimaryButton onClick={() => this.setState({ error: null })}>Try again</PrimaryButton>
      </div>
    );
  }
}
