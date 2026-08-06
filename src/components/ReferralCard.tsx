import { useEffect, useState } from "react";
import { Gift, Copy, Check, Share2 } from "lucide-react";
import { Tap } from "./ui";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { myReferralCode, referralShareText, redeemReferral, syncReferralRewards, REFERRAL_REDEEMER_DAYS, type ReferralTrackerSummary } from "../lib/referral";
import { useT } from "../lib/useT";

/** Settings/prompt card: share your referral code (free Pro for both), or redeem a friend's. */
export default function ReferralCard({ compact = false, onInviteAction }: { compact?: boolean; onInviteAction?: (action: "copy" | "share") => void }) {
  const t = useT();
  const code = myReferralCode();
  const [copied, setCopied] = useState(false);
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [referredCount, setReferredCount] = useState(0);
  const [tracker, setTracker] = useState<ReferralTrackerSummary | null>(null);

  // On open, register our code + claim any reward earned from friends who redeemed it.
  useEffect(() => {
    let cancelled = false;
    syncReferralRewards().then((s) => {
      if (cancelled || !s) return;
      setReferredCount(s.referredCount);
      setTracker(s.tracker || null);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const copy = async () => {
    try {
      await copyTextToClipboard(code);
      setCopied(true);
      haptics.success();
      setTimeout(() => setCopied(false), 1800);
      onInviteAction?.("copy");
    } catch { haptics.error(); }
  };

  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: unknown) => Promise<void> };
    try {
      if (nav.share) {
        await nav.share({ text: referralShareText(), url: "https://getfasti.com" });
        onInviteAction?.("share");
        return;
      }
    } catch { /* user dismissed */ return; }
    await copy(); // no native share → copy the code as a fallback
  };

  const redeem = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const res = await redeemReferral(entry);
    setMsg(res.ok ? { ok: true, text: `🎉 ${t("referral.unlocked", { days: res.days })}` } : { ok: false, text: res.error });
    if (res.ok) { setEntry(""); haptics.success(); } else { haptics.warning(); }
    setBusy(false);
  };

  return (
    <div className={compact ? "" : "mb-6"}>
      {!compact && <div className="text-[12px] uppercase tracking-wide font-semibold mb-2.5 px-1" style={{ color: "var(--text-dim)" }}>{t("referral.section")}</div>}
      <div className="glass rounded-3xl p-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <Gift size={18} color="var(--accent-soft)" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-bold">{t("referral.offer", { days: REFERRAL_REDEEMER_DAYS })}</div>
            <div className="text-[12.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
              {t("referral.body")}{referredCount > 0 ? ` ${t("referral.joinedSoFar", { n: referredCount })}` : ""}
            </div>
          </div>
        </div>

        {!compact && tracker && (
          <div className="mt-3 rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
            <div className="text-[11px] uppercase tracking-wide font-semibold mb-2" style={{ color: "var(--text-dim)" }}>{t("referral.tracker.title")}</div>
            <dl className="grid grid-cols-2 gap-2 text-center">
              <div className="rounded-xl px-2 py-2" style={{ background: "var(--card)" }}>
                <dd className="text-[18px] font-bold">{tracker.friendsJoined}</dd>
                <dt className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("referral.tracker.friendsJoined")}</dt>
              </div>
              <div className="rounded-xl px-2 py-2" style={{ background: "var(--card)" }}>
                <dd className="text-[18px] font-bold">{tracker.daysEarned}</dd>
                <dt className="text-[11.5px]" style={{ color: "var(--text-dim)" }}>{t("referral.tracker.daysEarned")}</dt>
              </div>
            </dl>
          </div>
        )}

        {/* Your code */}
        <div className="flex items-center gap-2 mt-3">
          <div className="flex-1 rounded-2xl px-3 py-2.5 font-mono text-[15px] font-bold tracking-wide text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>{code}</div>
          <Tap haptic="light" onClick={copy} ariaLabel={t("referral.copyCode")} className="w-11 h-11 rounded-2xl flex items-center justify-center glass">
            {copied ? <Check size={17} color="#4ade80" /> : <Copy size={16} />}
          </Tap>
          <Tap haptic="medium" onClick={share} ariaLabel={t("referral.shareCode")} className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: "var(--grad)", color: "#fff" }}>
            <Share2 size={16} />
          </Tap>
        </div>

        {/* Redeem a friend's code */}
        <div className="flex items-center gap-2 mt-2">
          <input
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void redeem(); } }}
            placeholder={t("referral.enterCode")}
            className="flex-1 rounded-2xl px-3 py-2.5 text-[14px] outline-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
          <Tap haptic="medium" onClick={() => void redeem()} disabled={!entry.trim() || busy}
            className="px-4 py-2.5 rounded-2xl text-[13px] font-semibold"
            style={{ background: entry.trim() && !busy ? "var(--grad)" : "var(--fill-2)", color: entry.trim() && !busy ? "#fff" : "var(--text-dim)" }}>
            {t("referral.redeem")}
          </Tap>
        </div>
        {msg && <div className="text-[12px] mt-2 px-1" style={{ color: msg.ok ? "#4ade80" : "#ffb454" }}>{msg.text}</div>}
      </div>
    </div>
  );
}
