import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { UsersRound, X } from "lucide-react";
import { Spinner, Tap, PrimaryButton, spring } from "./ui";
import { joinGroup, previewGroupInvite, type GroupInvitePreview } from "../lib/groups";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";

export default function GroupInviteClaimScreen({ token, onClose, onClaimed }: { token: string; onClose: () => void; onClaimed: () => void }) {
  const t = useT();
  const [preview, setPreview] = useState<GroupInvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [joining, setJoining] = useState(false);
  const [joined, setJoined] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await previewGroupInvite(token);
        if (!cancelled) setPreview(res);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : t("people.groupInvite.unavailable"));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [token, t]);

  const join = async () => {
    if (joining) return;
    setJoining(true);
    setError("");
    try {
      await joinGroup(token);
      setJoined(true);
      haptics.success();
      onClaimed();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("people.groups.joinFailed"));
      haptics.error();
    } finally {
      setJoining(false);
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
        <UsersRound size={28} color="#fff" />
      </div>

      {loading ? (
        <Spinner />
      ) : error && !preview ? (
        <div className="text-center max-w-xs">
          <div className="text-[16px] font-bold">{t("people.groupInvite.unavailableTitle")}</div>
          <div className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{error}</div>
        </div>
      ) : preview ? (
        <div className="w-full max-w-sm">
          <div className="text-center">
            <div className="text-[19px] font-bold">{t("people.groupInvite.invitedTo", { name: preview.groupName })}</div>
            <div className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>
              {t("people.groupInvite.hostedBy", { name: preview.ownerName, n: preview.memberCount })}
            </div>
          </div>

          {error && <div className="text-[12px] font-semibold text-center mt-3" style={{ color: "#ff8f9b" }}>{error}</div>}

          <div className="mt-5">
            {joined ? (
              <div className="text-[14px] font-bold text-center py-3" style={{ color: "var(--accent-soft)" }}>{t("people.groupInvite.joined")}</div>
            ) : (
              <PrimaryButton onClick={() => void join()} loading={joining}>
                {t("people.groups.join")}
              </PrimaryButton>
            )}
          </div>
        </div>
      ) : null}
    </motion.div>
  );
}
