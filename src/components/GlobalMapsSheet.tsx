import { lazy, Suspense, useEffect, useState } from "react";
import { Navigation, Map as MapIcon, Apple, LocateFixed } from "lucide-react";
import { Sheet, Tap, Spinner } from "./ui";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { resolveProvider, placeUrl, directionsUrl, openExternal, type MapsTarget } from "../lib/maps";
import { getCurrentLocation, locationSupported } from "../lib/permissions";
import { haptics } from "../lib/haptics";

const MiniMap = lazy(() => import("./MiniMap"));

/**
 * Single, app-wide maps action sheet. Any component opens it via
 * useStore().openMaps(location) — avoids nested sheets entirely.
 */
export default function GlobalMapsSheet() {
  const t = useT();
  const location = useStore((s) => s.mapsSheetLocation);
  const close = useStore((s) => s.closeMaps);
  const provider = useStore((s) => s.mapsProvider);
  const preferred = resolveProvider(provider);
  const loc = location || "";

  const [locating, setLocating] = useState(false);
  const [locErr, setLocErr] = useState(false);
  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number } | null>(null);

  useEffect(() => {
    if (!location) {
      setCurrentLocation(null);
      return;
    }
    let cancelled = false;
    getCurrentLocation().then((pos) => { if (!cancelled) setCurrentLocation(pos); });
    return () => { cancelled = true; };
  }, [location]);

  const go = (kind: "place" | "directions", target: MapsTarget) => {
    haptics.impact("medium");
    openExternal(kind === "place" ? placeUrl(loc, target) : directionsUrl(loc, target));
    close();
  };

  const fromMyLocation = async () => {
    if (locating) return;
    haptics.impact("medium");
    setLocating(true);
    setLocErr(false);
    try {
      const pos = await getCurrentLocation({
        allowCached: true,
        cacheMaxAgeMs: 5 * 60_000,
        highAccuracy: true,
        timeoutMs: 12000,
        maximumAgeMs: 60_000,
        requestPermission: true,
      });
      if (!pos) { setLocErr(true); haptics.error(); return; }
      openExternal(directionsUrl(loc, preferred, `${pos.lat},${pos.lng}`));
      haptics.success();
      close();
    } finally {
      setLocating(false);
    }
  };

  return (
    <Sheet open={!!location} onClose={close} title={loc}>
      <div className="pb-2">
        {location && (
          <Suspense fallback={<div className="rounded-2xl shimmer" style={{ height: 150 }} />}>
            <MiniMap location={loc} near={currentLocation} />
          </Suspense>
        )}

        <Tap haptic="none" onClick={() => go("directions", preferred)}
          className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl mt-3"
          style={{ background: "var(--grad)" }}>
          <Navigation size={20} color="#fff" />
          <div className="flex-1 text-left">
            <div className="text-[15px] font-semibold text-white">{t("maps.directions")}</div>
            <div className="text-[12px]" style={{ color: "rgba(255,255,255,0.8)" }}>
              {preferred === "apple" ? t("maps.apple") : t("maps.google")}
            </div>
          </div>
        </Tap>

        {locationSupported() && (
          <Tap haptic="none" onClick={fromMyLocation}
            className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl mt-2"
            style={{ background: "var(--fill)", opacity: locating ? 0.6 : 1 }}>
            {locating ? <Spinner size={18} /> : <LocateFixed size={20} color="var(--accent-soft)" />}
            <div className="flex-1 text-left">
              <span className="text-[15px] font-semibold">{t("maps.fromMyLocation")}</span>
              {locErr && <div className="text-[11.5px]" style={{ color: "#ffb454" }}>{t("maps.locationDenied")}</div>}
            </div>
          </Tap>
        )}

        <Tap haptic="none" onClick={() => go("place", preferred)}
          className="w-full flex items-center gap-3 px-4 py-3.5 rounded-2xl mt-2"
          style={{ background: "var(--fill)" }}>
          <MapIcon size={20} color="var(--accent-soft)" />
          <span className="text-[15px] font-semibold">{t("maps.place")}</span>
        </Tap>

        {/* explicit provider choice */}
        <div className="flex gap-2 mt-3">
          <Tap haptic="light" onClick={() => go("directions", "apple")}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <Apple size={16} color="var(--text)" />
            <span className="text-[13px] font-semibold">{t("maps.apple")}</span>
          </Tap>
          <Tap haptic="light" onClick={() => go("directions", "google")}
            className="flex-1 flex items-center justify-center gap-2 py-3 rounded-2xl"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <MapIcon size={16} color="var(--text)" />
            <span className="text-[13px] font-semibold">{t("maps.google")}</span>
          </Tap>
        </div>
      </div>
    </Sheet>
  );
}
