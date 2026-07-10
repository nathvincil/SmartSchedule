import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { Calendar, X } from "lucide-react";
import { Spinner, Tap, PrimaryButton, spring } from "./ui";
import { claimShareLink, previewShareLink, type ShareLinkPreview } from "../lib/shareLink";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";

export default function ShareLinkClaimScreen({ token, onClose, onClaimed }: { token: string; onClose: () => void; onClaimed: () => void }) {
  const t = useT();
  const [preview, setPreview] = useState<ShareLinkPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [claiming, setClaiming] = useState(false);
  const [claimed, setClaimed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await previewShareLink(token);
        if (!cancelled) setPreview(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t("people.link.unavailable"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [token, t]);

  const claim = async () => {
    if (claiming) return;
    setClaiming(true);
    setError("");
    try {
      await claimShareLink(token);
      setClaimed(true);
      haptics.success();
      onClaimed();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("people.link.claimFailed"));
      haptics.error();
    } finally {
      setClaiming(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={spring}
      className="fixed inset-0 z-[60] flex flex-col items-center justify-center px-6" style={{ background: "var(--bg)" }}
    >
      <Tap haptic="light" onClick={onClose} ariaLabel={t("people.link.close")} className="absolute top-[calc(var(--safe-top)+12px)] right-5 w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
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
              <div key={i} className="rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2 text-[13px]" style={{ background: "var(--fill)" }}>
                <span className="font-bold truncate">{event.title}</span>
                <span className="shrink-0" style={{ color: "var(--text-dim)" }}>{event.date}</span>
              </div>
            ))}
          </div>

          {error && <div className="text-[12px] font-semibold text-center mt-3" style={{ color: "#ff8f9b" }}>{error}</div>}

          <div className="mt-5">
            {claimed ? (
              <div className="text-[14px] font-bold text-center py-3" style={{ color: "var(--accent-soft)" }}>{t("people.link.claimed")}</div>
            ) : (
              <PrimaryButton onClick={() => void claim()} loading={claiming}>
                {t("people.link.claim")}
              </PrimaryButton>
            )}
          </div>
        </div>
      ) : null}
    </motion.div>
  );
}
