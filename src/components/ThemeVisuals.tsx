import { Capacitor } from "@capacitor/core";
import { ACCENT_META, themeCssVariables, type Accent } from "../lib/tiers";
import { flagEmojiForRegion, regionLabel } from "../lib/region";
import { themeIconDataUrl } from "../lib/themeIcon";

export function ThemeBackdrop({ theme, compact = false, launch = false, animated = true }: { theme: Accent; compact?: boolean; launch?: boolean; animated?: boolean }) {
  const meta = ACCENT_META[theme] || ACCENT_META.default;
  const flag = meta.flagRegion ? flagEmojiForRegion(meta.flagRegion) : "";
  const isAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  // Theme scenery is intentionally still shown on Android, but it must not
  // hold the compositor at 60 fps underneath every application surface.
  const shouldAnimate = animated && !isAndroid;
  return (
    <div
      className={`theme-backdrop ${compact ? "theme-backdrop-compact" : ""} ${launch ? "theme-backdrop-launch" : ""}`}
      data-theme-backdrop={meta.backdrop}
      data-flag-region={meta.flagRegion || undefined}
      data-animated={shouldAnimate ? "true" : "false"}
      style={themeCssVariables(theme)}
      aria-hidden="true"
    >
      {flag && (
        <span className="theme-flag-cloth" title={regionLabel(meta.flagRegion)}>
          <span className="theme-flag-glyph">{meta.iconGlyph || flag}</span>
        </span>
      )}
      {theme === "halloween" && (
        <span className="theme-halloween-scene">
          <span className="theme-halloween-moon" />
          <span className="theme-halloween-bat theme-halloween-bat-a" />
          <span className="theme-halloween-bat theme-halloween-bat-b" />
          <span className="theme-halloween-mist theme-halloween-mist-a" />
          <span className="theme-halloween-mist theme-halloween-mist-b" />
          <span className="theme-halloween-pumpkin theme-halloween-pumpkin-a">
            <span className="theme-halloween-eye theme-halloween-eye-left" />
            <span className="theme-halloween-eye theme-halloween-eye-right" />
            <span className="theme-halloween-mouth" />
          </span>
          <span className="theme-halloween-pumpkin theme-halloween-pumpkin-b">
            <span className="theme-halloween-eye theme-halloween-eye-left" />
            <span className="theme-halloween-eye theme-halloween-eye-right" />
            <span className="theme-halloween-mouth" />
          </span>
        </span>
      )}
      {shouldAnimate && (
        <>
          <span className="theme-backdrop-particle theme-backdrop-particle-a" />
          <span className="theme-backdrop-particle theme-backdrop-particle-b" />
          <span className="theme-backdrop-particle theme-backdrop-particle-c" />
        </>
      )}
    </div>
  );
}

export function ThemeBrandMark({ theme, className = "", size = "md" }: { theme: Accent; className?: string; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      className={`theme-brand-mark theme-brand-mark-${size} ${className}`}
      data-brand-theme={theme}
      style={themeCssVariables(theme)}
      aria-hidden="true"
    >
      <img
        className="theme-brand-image"
        src={themeIconDataUrl(theme)}
        alt=""
        draggable={false}
        loading={size === "lg" ? "eager" : "lazy"}
        decoding={size === "lg" ? "sync" : "async"}
        fetchPriority={size === "lg" ? "high" : "auto"}
      />
    </span>
  );
}
