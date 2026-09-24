import { useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import Portal from "./Portal";
import { UsersRound, X } from "lucide-react";
import { PrimaryButton, Spinner, Tap, spring } from "./ui";
import { connectSocialProfile, lookupSocialProfile } from "../lib/peopleHub";
import { shareOwnerAccent } from "../lib/shareScope";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import type { SocialProfile } from "../lib/types";
import { socialProfileHandleForDisplay, socialProfileNameForDisplay } from "../lib/userFacingText";

function initials(profile: SocialProfile): string {
  const source = socialProfileNameForDisplay(profile, "F");
  return source.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "F";
}

export default function PeopleProfileInviteScreen({
  query,
  myUid,
  onClose,
  onAdded,
}: {
  query: string;
  myUid?: string;
  onClose: () => void;
  onAdded: () => void;
}) {
  const t = useT();
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    setProfile(null);
    setSent(false);
    void lookupSocialProfile(query)
      .then((found) => {
        if (cancelled) return;
        if (myUid && found.uid === myUid) {
          setError(t("people.search.self"));
          return;
        }
        setProfile(found);
      })
      .catch(() => {
        if (!cancelled) setError(t("people.invite.unavailable"));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [query, myUid, t]);

  const accent = useMemo(() => (profile ? shareOwnerAccent(profile.uid) : null), [profile]);

  const connect = async () => {
    if (!profile || connecting) return;
    setConnecting(true);
    setError("");
    try {
      await connectSocialProfile(profile);
      setSent(true);
      haptics.success();
      onAdded();
    } catch {
      setError(t("people.error.connect"));
      haptics.error();
    } finally {
      setConnecting(false);
    }
  };

  return (
    <Portal>
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={spring}
      className="fixed inset-0 z-[60] flex flex-col items-center overflow-y-auto overscroll-contain px-6"
      style={{ background: "var(--bg)", paddingTop: "calc(var(--safe-top) + 72px)", paddingBottom: "calc(var(--safe-bottom) + 28px)" }}
    >
      <Tap haptic="light" onClick={onClose} ariaLabel={t("people.invite.close")} className="absolute top-[calc(var(--safe-top)+12px)] right-5 w-9 h-9 rounded-full flex items-center justify-center" style={{ background: "var(--fill)" }}>
        <X size={16} />
      </Tap>

      <div className="w-16 h-16 rounded-3xl flex items-center justify-center mb-5" style={{ background: "var(--grad)" }}>
        <UsersRound size={28} color="#fff" />
      </div>

      {loading ? (
        <Spinner />
      ) : error && !profile ? (
        <div className="text-center max-w-xs">
          <div className="text-[16px] font-bold">{t("people.invite.unavailableTitle")}</div>
          <div className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{error}</div>
        </div>
      ) : profile && accent ? (
        <div className="w-full max-w-sm">
          <div className="text-center">
            <div
              className="w-16 h-16 rounded-2xl flex items-center justify-center mx-auto mb-4 text-[20px] font-black text-white"
              style={{ background: `linear-gradient(135deg, ${accent.border}, var(--accent))` }}
            >
              {initials(profile)}
            </div>
            <div className="text-[19px] font-bold">{t("people.invite.title", { name: socialProfileNameForDisplay(profile, t("people.profile.shareNameFallback")) })}</div>
            {socialProfileHandleForDisplay(profile) && <div className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>
              {socialProfileHandleForDisplay(profile)}
            </div>}
          </div>

          <div className="mt-5 rounded-[22px] p-4 text-[13px] leading-snug" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
            {t("people.invite.sub")}
          </div>

          {error && <div className="text-[12px] font-semibold text-center mt-3" style={{ color: "#ff8f9b" }}>{error}</div>}

          <div className="mt-5">
            {sent ? (
              <div className="text-[14px] font-bold text-center py-3" style={{ color: "var(--accent-soft)" }}>{t("people.invite.sent")}</div>
            ) : (
              <PrimaryButton onClick={() => void connect()} loading={connecting}>
                {t("people.invite.add")}
              </PrimaryButton>
            )}
          </div>
        </div>
      ) : null}
    </motion.div>
    </Portal>
  );
}
