import { useEffect, useMemo, useState } from "react";
import ShareScopeSheet from "./ShareScopeSheet";
import { Sheet, Spinner, Tap } from "./ui";
import { cachedPeopleHubData, fetchPeopleHubData } from "../lib/peopleHub";
import type { ShareScopeDraft } from "../lib/shareScope";
import type { SocialConnection, SocialProfile } from "../lib/types";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";

function personInitial(profile: SocialProfile): string {
  return (profile.displayName || profile.handle || "F").trim().charAt(0).toUpperCase() || "F";
}

export default function ShareScheduleFlow({
  open,
  onClose,
  onDone,
  target,
  initialScope,
  chatNotifyToUid,
}: {
  open: boolean;
  onClose: () => void;
  onDone?: () => void | Promise<void>;
  /** When set, skip the person picker and go straight to scope. */
  target?: SocialProfile | null;
  initialScope?: ShareScopeDraft | null;
  /** Notify this uid in chat after creating a share (used from ChatScreen). */
  chatNotifyToUid?: string;
}) {
  const t = useT();
  const [connections, setConnections] = useState<SocialConnection[]>(() =>
    (cachedPeopleHubData()?.connections || []).filter((c) => c.status === "accepted"),
  );
  const [loading, setLoading] = useState(false);
  const [picked, setPicked] = useState<SocialProfile | null>(target || null);
  const [scopeOpen, setScopeOpen] = useState(!!target);

  useEffect(() => {
    if (!open) return;
    setPicked(target || null);
    setScopeOpen(!!target);
    const cached = cachedPeopleHubData();
    if (cached) setConnections(cached.connections.filter((c) => c.status === "accepted"));
    setLoading(true);
    void fetchPeopleHubData()
      .then((hub) => setConnections(hub.connections.filter((c) => c.status === "accepted")))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open, target]);

  const pickerOpen = open && !scopeOpen;
  const accepted = useMemo(() => connections.filter((c) => c.profile), [connections]);

  const closeAll = () => {
    setScopeOpen(false);
    setPicked(target || null);
    onClose();
  };

  const finish = async () => {
    setScopeOpen(false);
    setPicked(target || null);
    await onDone?.();
    onClose();
  };

  return (
    <>
      <Sheet open={pickerOpen} onClose={closeAll} title={t("people.share.pickPerson")}>
        {loading && accepted.length === 0 ? (
          <div className="py-10 flex justify-center"><Spinner /></div>
        ) : accepted.length === 0 ? (
          <div className="rounded-[14px] p-4 text-center text-[13px] leading-relaxed" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
            {t("people.share.noConnections")}
          </div>
        ) : (
          <div
            className="rounded-[16px] overflow-hidden [&>*+*]:border-t [&>*+*]:border-[color:var(--card-border)]"
            style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}
          >
            {accepted.map((connection) => {
              const profile = connection.profile!;
              return (
                <Tap
                  key={connection.pairId}
                  haptic="light"
                  onClick={() => {
                    haptics.selection();
                    setPicked(profile);
                    setScopeOpen(true);
                  }}
                  className="w-full px-3.5 py-3 flex items-center gap-3 text-left"
                >
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 overflow-hidden text-[14px] font-semibold"
                    style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}
                  >
                    {profile.photoRef ? <img src={profile.photoRef} alt="" className="w-full h-full object-cover" /> : personInitial(profile)}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold truncate">{profile.displayName || profile.handle}</div>
                    {profile.handle && <div className="text-[12px] truncate" style={{ color: "var(--text-dim)" }}>@{profile.handle}</div>}
                  </div>
                </Tap>
              );
            })}
          </div>
        )}
      </Sheet>

      <ShareScopeSheet
        open={open && scopeOpen && !!picked}
        target={picked}
        initialScope={initialScope}
        chatNotifyToUid={chatNotifyToUid}
        onClose={() => {
          if (target) closeAll();
          else {
            setScopeOpen(false);
            setPicked(null);
          }
        }}
        onDone={finish}
      />
    </>
  );
}
