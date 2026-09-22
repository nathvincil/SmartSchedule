import { ACCENT_META, type Accent } from "./themeCatalog";

function publicAssetUrl(path: string): string {
  const configuredBase = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || "/";
  const base = configuredBase.endsWith("/") ? configuredBase : `${configuredBase}/`;
  return `${base}${path.replace(/^\/+/, "")}`;
}

/** The generated theme assets keep the canonical Fasti mark while changing
 * the tile itself, matching the native alternate launcher icon. */
export function themeIconDataUrl(theme: Accent): string {
  return theme === "default"
    ? publicAssetUrl("app-icon.png")
    : publicAssetUrl(`theme-icons/FastiThemeIcon_${encodeURIComponent(theme)}.png`);
}

export function applyThemeIcon(theme: Accent): void {
  if (typeof document === "undefined") return;
  const href = themeIconDataUrl(theme);
  let link = document.querySelector<HTMLLinkElement>('link[data-fasti-theme-icon="true"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    link.type = "image/png";
    link.dataset.fastiThemeIcon = "true";
    document.head.appendChild(link);
  }
  link.href = href;

  let touchIcon = document.querySelector<HTMLLinkElement>('link[data-fasti-theme-touch-icon="true"]');
  if (!touchIcon) {
    touchIcon = document.createElement("link");
    touchIcon.rel = "apple-touch-icon";
    touchIcon.dataset.fastiThemeTouchIcon = "true";
    document.head.appendChild(touchIcon);
  }
  touchIcon.href = href;

  let themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!themeColor) {
    themeColor = document.createElement("meta");
    themeColor.name = "theme-color";
    document.head.appendChild(themeColor);
  }
  themeColor.content = (ACCENT_META[theme] || ACCENT_META.default).colors[0];
}
