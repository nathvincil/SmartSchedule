import { ACCENT_META, ALL_ACCENTS, activeDynamicThemes, type Accent, type ThemeKind } from "./tiers";
import { selectFeaturedTheme } from "./whatsNew";

export type ThemeShopFilter = "featured" | "all" | ThemeKind | "available";

function uniqueThemes(themes: readonly (Accent | null | undefined)[]): Accent[] {
  return [...new Set(themes.filter((theme): theme is Accent => !!theme && !!ACCENT_META[theme]))];
}

export function featuredThemesForShop(options: {
  date?: Date;
  region?: string;
  requestedTheme?: Accent | null;
  currentTheme?: Accent | null;
  limit?: number;
} = {}): Accent[] {
  const date = options.date || new Date();
  const daily = selectFeaturedTheme({ date, region: options.region }).theme;
  const active = activeDynamicThemes({ date, region: options.region });
  const themes = uniqueThemes([
    options.requestedTheme,
    daily,
    ...active,
    options.currentTheme,
    "default",
    ...ALL_ACCENTS,
  ]);
  return themes.slice(0, Math.max(1, options.limit || 6));
}

export function filterThemeShopThemes(options: {
  themes?: readonly Accent[];
  featuredThemes: readonly Accent[];
  filter: ThemeShopFilter;
  query?: string;
  availableThemes?: readonly Accent[];
}): Accent[] {
  const source = options.filter === "featured"
    ? options.featuredThemes
    : options.themes || ALL_ACCENTS;
  const available = new Set(options.availableThemes || []);
  const query = String(options.query || "").trim().toLocaleLowerCase();

  return uniqueThemes(source).filter((theme) => {
    const meta = ACCENT_META[theme];
    if (options.filter === "available" && !available.has(theme)) return false;
    if (!["featured", "all", "available"].includes(options.filter) && meta.kind !== options.filter) return false;
    if (!query) return true;
    const searchable = [meta.label, meta.kind, meta.includedTier, meta.motion, meta.pattern, theme].join(" ").toLocaleLowerCase();
    return searchable.includes(query);
  });
}
