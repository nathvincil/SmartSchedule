import { useEffect, useMemo, useState } from "react";
import { Clock, MapPin, Navigation, X } from "lucide-react";
import { motion } from "motion/react";
import { useStore } from "../lib/store";
import { COMMUTE_METHODS } from "../lib/commute";
import { directionsUrl, openExternal, resolveProvider, rideShareUrl } from "../lib/maps";
import { getCurrentLocation } from "../lib/permissions";
import { fmtTime } from "../lib/date";
import type { CommuteMethod, SchedEvent } from "../lib/types";
import { haptics } from "../lib/haptics";
import { PrimaryButton, Sheet, Tap, spring } from "./ui";
import { useT } from "../lib/useT";
import { CommuteMethodMark, RIDESHARE_METHODS, STANDARD_COMMUTE_METHODS } from "./CommuteMethodMark";

type PromptState = {
  event: SchedEvent;
  destination: string;
  origin?: string;
  selected: CommuteMethod;
  faster?: CommuteMethod;
};

export default function CommuteActionPrompt() {
  const t = useT();
  const events = useStore((s) => s.events);
  const goals = useStore((s) => s.goals);
  const provider = useStore((s) => s.mapsProvider);
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let removed = false;
    let handle: { remove: () => Promise<void> } | null = null;
    (async () => {
      try {
        const { LocalNotifications } = await import("@capacitor/local-notifications");
        handle = await LocalNotifications.addListener("localNotificationActionPerformed", (action) => {
          const notification = action.notification as any;
          const extra = notification?.extra || notification?.data?.extra || notification?.data || {};
          if (extra?.kind !== "commute") return;
          const base = useStore.getState().events.find((e) => e.id === extra.eventId);
          if (!base || !base.location?.trim()) return;
          const occurrence: SchedEvent = {
            ...base,
            date: String(extra.occurrenceDate || base.date),
            start: String(extra.eventStart || base.start),
          };
          setPrompt({
            event: occurrence,
            destination: String(extra.destination || base.location),
            origin: typeof extra.origin === "string" ? extra.origin : undefined,
            selected: (extra.method as CommuteMethod) || occurrence.commuteMethod || useStore.getState().goals.commuteMethod || "transit",
            faster: typeof extra.fasterMethod === "string" ? (extra.fasterMethod as CommuteMethod) : undefined,
          });
          haptics.success();
        });
        if (removed && handle) await handle.remove();
      } catch {
        /* local notifications unavailable */
      }
    })();
    return () => {
      removed = true;
      handle?.remove().catch(() => {});
    };
  }, []);

  const selected = prompt?.selected || "transit";
  const selectedMeta = COMMUTE_METHODS[selected];
  const selectedIsRide = !!selectedMeta.rideShare;
  const preferred = useMemo(() => prompt?.event.commuteMethod || goals.commuteMethod || "transit", [prompt?.event.commuteMethod, goals.commuteMethod]);

  const close = () => {
    haptics.impact("light");
    setPrompt(null);
  };

  const start = async () => {
    if (!prompt || opening) return;
    setOpening(true);
    haptics.impact("medium");
    try {
      const origin = await bestOrigin(prompt.origin);
      const url = selected === "uber" || selected === "lyft"
        ? rideShareUrl(prompt.destination, selected, origin)
        : directionsUrl(prompt.destination, resolveProvider(provider), origin, selected);
      openExternal(url);
      haptics.success();
      setPrompt(null);
    } finally {
      setOpening(false);
    }
  };

  return (
    <Sheet open={!!prompt} onClose={close} title="Start directions?">
      {prompt && (
        <div className="pb-2 space-y-4">
          <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring}
            className="rounded-2xl p-3.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}>
                <MapPin size={18} color="var(--accent-soft)" />
              </div>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold truncate">{prompt.event.title}</div>
                <div className="text-[12.5px] mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{prompt.destination}</div>
                <div className="flex items-center gap-1.5 text-[12px] mt-1" style={{ color: "var(--text-dim)" }}>
                  <Clock size={12} />
                  {fmtTime(prompt.event.start)}
                </div>
              </div>
            </div>
          </motion.div>

          {prompt.faster && prompt.faster !== selected && (
            <Tap haptic="selection" onClick={() => setPrompt((p) => p ? { ...p, selected: prompt.faster! } : p)}
              className="w-full rounded-2xl px-3.5 py-3 text-left flex items-center gap-3"
              style={{ background: "color-mix(in srgb, var(--accent) 12%, var(--fill))", border: "1px solid color-mix(in srgb, var(--accent) 32%, transparent)" }}>
              <Navigation size={17} color="var(--accent-soft)" />
              <div className="min-w-0">
                <div className="text-[13px] font-semibold">Faster option available</div>
                <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>Switch to {t(`commute.${prompt.faster}`)} to leave later.</div>
              </div>
            </Tap>
          )}

          <div className="space-y-2.5">
            <div className="grid grid-cols-4 gap-2">
              {STANDARD_COMMUTE_METHODS.map((method) => {
                const active = selected === method;
                return (
                  <Tap key={method} haptic="selection" onClick={() => setPrompt((p) => p ? { ...p, selected: method } : p)}
                    className="relative min-h-[64px] rounded-2xl px-1.5 py-2.5 flex flex-col items-center justify-center gap-1 text-center"
                    style={{
                      background: active ? "var(--grad)" : "var(--fill)",
                      color: active ? "#fff" : "var(--text)",
                      border: `1px solid ${active ? "transparent" : "var(--card-border)"}`,
                    }}>
                    {method === preferred && !active && <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full" style={{ background: "var(--accent-soft)" }} />}
                    <CommuteMethodMark method={method} active={active} size="compact" />
                    <span className="text-[11px] font-semibold leading-tight">{t(`commute.${method}`)}</span>
                  </Tap>
                );
              })}
            </div>
            <div className="rounded-2xl p-2.5" style={{ background: "color-mix(in srgb, var(--fill) 82%, transparent)", border: "1px solid var(--card-border)" }}>
              <div className="text-[10px] uppercase font-bold mb-2 px-1" style={{ color: "var(--text-dim)", letterSpacing: 0 }}>{t("commute.rideshare")}</div>
              <div className="grid grid-cols-2 gap-2">
                {RIDESHARE_METHODS.map((method) => {
                  const active = selected === method;
                  return (
                    <Tap key={method} haptic="selection" ariaLabel={t(`commute.${method}`)} onClick={() => setPrompt((p) => p ? { ...p, selected: method } : p)}
                      className="relative min-h-[54px] rounded-xl px-2 py-2.5 flex items-center justify-center text-center"
                      style={{
                        background: active ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "var(--fill)",
                        color: "var(--text)",
                        border: `1px solid ${active ? "color-mix(in srgb, var(--accent) 55%, transparent)" : "var(--card-border)"}`,
                      }}>
                      {method === preferred && !active && <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full" style={{ background: "var(--accent-soft)" }} />}
                      <CommuteMethodMark method={method} active={active} size="compact" />
                    </Tap>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-[1fr_auto] gap-2">
            <PrimaryButton onClick={start} loading={opening}>
              {selectedIsRide ? `Open ${selectedMeta.label}` : "Start directions"}
            </PrimaryButton>
            <Tap haptic="light" onClick={close} ariaLabel="Decline directions"
              className="w-[54px] min-h-[52px] rounded-2xl flex items-center justify-center"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <X size={18} />
            </Tap>
          </div>
        </div>
      )}
    </Sheet>
  );
}

async function bestOrigin(fallback?: string): Promise<string | undefined> {
  try {
    const pos = await getCurrentLocation({ highAccuracy: true, timeoutMs: 9000, maximumAgeMs: 60_000 });
    if (pos) return undefined;
  } catch {
    /* use fallback */
  }
  return fallback;
}
