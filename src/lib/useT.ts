import { useCallback } from "react";
import { useStore } from "./store";
import { translate } from "./i18n";

/** Returns a translate function bound to the current language. */
export function useT() {
  const lang = useStore((s) => s.language);
  return useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang]
  );
}
