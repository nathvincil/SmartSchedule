import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import Portal from "./Portal";
import { Calendar, X } from "lucide-react";
import { Spinner, Tap, PrimaryButton, spring } from "./ui";
import { claimShareLink, previewShareLink, type ShareLinkPreview } from "../lib/shareLink";
import { haptics } from "../lib/haptics";
import { friendlyApiError } from "../lib/apiErrors";
import { useT } from "../lib/useT";
import { trackAnalyticsEvent } from "../lib/analytics";
import { refreshSharedEventsNow } from "../lib/shareSync";
import { useStore } from "../lib/store";

export default function ShareLinkClaimScreen({ token, onClose, onClaimed }: { token: string; onClose: () => void; onClaimed: () => void }) {
  const t = useT();
  const [preview, setPreview] = useState<ShareLinkPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [claimedShareId, setClaimedShareId] = useState("");
  const [refreshFailed, setRefreshFailed] = useState(false);
  const requestVersion = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    requestVersion.current++;
    busy.current = false;
    setLoading(true); setPreview(null); setError(""); setClaimed(false); setClaiming(false); setClaimedShareId(""); setRefreshFailed(false);
    (async () => {
      try {
        const res = await previewShareLink(token);
        if (!cancelled) {
          setPreview(res);
          trackAnalyticsEvent({ name: "share_preview_viewed", feature: "sharing", path: "/share-preview", meta: { events: res.eventCount } });
        }
      } catch (err) {
        if (!cancelled) setError(friendlyApiError(err, t));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; requestVersion.current++; };
  }, [token, t]);

  const refresh = async (shareId: string, version: number) => {
    try {
      await refreshSharedEventsNow();
      if (requestVersion.current !== version) return;
      setRefreshFailed(false);
      const count = Object.values(useStore.getState().sharedEvents).filter((event) => event.shareId === shareId).length;
      if (count > 0) trackAnalyticsEvent({ name: "share_recipient_activated", feature: "sharing", path: "/share-preview", meta: { events: count } });
    } catch {
      if (requestVersion.current === version) {
        setRefreshFailed(true);
        trackAnalyticsEvent({ name: "share_recipient_refresh_failed", feature: "sharing", path: "/share-preview" });
      }
    }
  };
  const claim = async () => {
    if (busy.current || claimed) return;
    busy.current = true;
    const version = requestVersion.current;
    setClaiming(true);
    setError("");
    try {
      trackAnalyticsEvent({ name: "share_claim_started", feature: "sharing", path: "/share-preview" });
      const result = await claimShareLink(token);
      trackAnalyticsEvent({ name: "share_claim_succeeded", feature: "sharing", path: "/share-preview" });
      if (requestVersion.current !== version) return;
      setClaimed(true); // Never claim twice if the subsequent content refresh fails.
      setClaimedShareId(result.shareId);
      await refresh(result.shareId, version);
      haptics.success();
    } catch (err) {
      if (requestVersion.current !== version) return;
      setError(friendlyApiError(err, t));
      haptics.error();
    } finally {
      if (requestVersion.current === version) { busy.current = false; setClaiming(false); }
    }
  };

  return (
    <Portal>
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={spring}
      className="fixed inset-0 z-[60] flex flex-col items-center overflow-y-auto overscroll-contain px-6"
      style={{ background: "var(--bg)", paddingTop: "calc(var(--safe-top) + 72px)", paddingBottom: "calc(var(--safe-bottom) + 28px)" }}
    >
      <Tap haptic="light" onClick={onClose} ariaLabel={t("people.link.close")} className="absolute top-[calc(var(--safe-top)+12px)] right-5 w-11 h-11 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
        <X size={16} />
      </Tap>

      <div className="w-16 h-16 rounded-3xl flex items-center justify-center mb-5" style={{ background: "var(--grad)" }}>
        <Calendar size={28} color="#fff" />
      </div>

      {loading ? (
        <Spinner />
      ) : error && !preview ? (
        <div className="text-center max-w-xs">
          <div className="text-[16px] font-bold">{t("people.link.unavailableTitle")}</div>
          <div className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{error}</div>
        </div>
      ) : preview ? (
        <div className="w-full max-w-sm">
          <div className="text-center">
            <div className="text-[19px] font-bold">{t("people.link.sharedBy", { name: preview.ownerName })}</div>
            <div className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("people.link.eventCount", { n: preview.eventCount })}</div>
          </div>

          <div className="mt-5 space-y-1.5 max-h-64 overflow-y-auto">
            {preview.events.map((event, i) => (
              <div key={i} className="growth-review-row">
                <span className="font-semibold block break-words">{event.title}</span>
                <span className="growth-secondary">{event.date} · {event.allDay ? t("detail.allDay") : `${event.start}–${event.end}`}</span>
              </div>
            ))}
          </div>

          <p className="growth-secondary mt-4">{t("growth.sharePrivacy")}</p>

          {error && <div className="text-[12px] font-semibold text-center mt-3" style={{ color: "#ff8f9b" }}>{error}</div>}

          <div className="mt-5">
            {claimed ? (
              <div><p className="growth-secondary mb-3" role="status">{t(claiming ? "growth.shareLoading" : refreshFailed ? "growth.sharePending" : "growth.shareSuccess")}</p>
                {refreshFailed && <PrimaryButton loading={claiming} onClick={async () => {
                  if (busy.current) return;
                  busy.current = true; setClaiming(true);
                  const version = requestVersion.current;
                  await refresh(claimedShareId, version);
                  if (requestVersion.current === version) { busy.current = false; setClaiming(false); }
                }}>{t("growth.retry")}</PrimaryButton>}
                <PrimaryButton onClick={onClaimed}>{t("ui.calendar")}</PrimaryButton></div>
            ) : (
              <PrimaryButton onClick={() => void claim()} loading={claiming}>
                {t("growth.shareCTA")}
              </PrimaryButton>
            )}
          </div>
        </div>
      ) : null}
    </motion.div>
    </Portal>
  );
}
