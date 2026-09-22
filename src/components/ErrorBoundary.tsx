import { Component, type ErrorInfo, type ReactNode } from "react";
import { PrimaryButton } from "./ui";
import { reportClientError } from "../lib/clientError";
import { LANGS, translate, type Lang } from "../lib/i18n";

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
    const locale = typeof document !== "undefined" ? document.documentElement.lang.split("-")[0] : "en";
    const language: Lang = (LANGS as readonly string[]).includes(locale) ? locale as Lang : "en";
    const t = (key: string) => translate(language, key);
    return (
      <div className="px-6 py-10 text-center" style={{ minHeight: "60dvh" }}>
        <div className="text-[20px] font-bold mb-2">{t("ui.errorTitle")}</div>
        <p className="text-[13px] mb-6 leading-relaxed" style={{ color: "var(--text-dim)" }}>
          {t("ui.errorBody")}
        </p>
        {this.state.error?.message && (
          <p className="text-[11px] mb-6 font-mono leading-relaxed break-words" style={{ color: "var(--text-dim)", opacity: 0.7 }}>
            {this.state.error.message.includes("185") || this.state.error.message.includes("Maximum update depth")
              ? t("ui.errorLoop")
              : this.state.error.message}
          </p>
        )}
        <PrimaryButton onClick={() => this.setState({ error: null })}>{t("ui.tryAgain")}</PrimaryButton>
      </div>
    );
  }
}
