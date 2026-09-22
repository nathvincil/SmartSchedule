import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { Tap } from "./ui";
import { trackAnalyticsEvent } from "../lib/analytics";

export default function PostImportOffer({ onUpgrade }: { onUpgrade: () => void }) {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const dismissed = useStore((s) => !!s.featurePrompts["inline-plus-v1"]);
  const hasImport = useStore((s) => s.importJobs.some((job) => job.accepted));
  const dismiss = useStore((s) => s.dismissFeaturePrompt);
  const visible = tier === "free" && hasImport && !dismissed;
  const card = useRef<HTMLElement>(null);
  const viewed = useRef(false);
  useEffect(() => {
    if (!visible || !card.current || viewed.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (viewed.current || !entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= 0.5)) return;
      viewed.current = true;
      trackAnalyticsEvent({ name: "inline_upgrade_viewed", feature: "billing", screen: "home" });
      observer.disconnect();
    }, { threshold: 0.5 });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, [visible]);
  if (!visible) return null;
  return <aside ref={card} className="growth-surface relative my-4 pr-14">
    <h2 className="text-base font-semibold">{t("growth.offerTitle")}</h2>
    <p className="growth-secondary mt-2">{t("growth.offerBody")}</p>
    <Tap className="min-h-11 mt-2 font-semibold" style={{ color: "var(--accent-soft)" }} onClick={() => { trackAnalyticsEvent({ name: "inline_upgrade_selected", feature: "billing", screen: "home" }); onUpgrade(); }}>{t("growth.offerCTA")}</Tap>
    <Tap className="absolute top-2 right-2 w-11 h-11 flex items-center justify-center" ariaLabel={t("common.close")} onClick={() => { dismiss("inline-plus-v1"); trackAnalyticsEvent({ name: "inline_upgrade_dismissed", feature: "billing", screen: "home" }); }}><X size={18}/></Tap>
  </aside>;
}
