import { useEffect, useState } from "react";
import { Gift, Copy, Check, Share2 } from "lucide-react";
import { Tap } from "./ui";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { myReferralCode, referralShareText, redeemReferral, syncReferralRewards, REFERRAL_REDEEMER_DAYS } from "../lib/referral";

/** Settings card: share your referral code (free Pro for both), or redeem a friend's. */
export default function ReferralCard({ compact = false }: { compact?: boolean }) {
  const code = myReferralCode();
  const [copied, setCopied] = useState(false);
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [referredCount, setReferredCount] = useState(0);

  // On open, register our code + claim any reward earned from friends who redeemed it.
  useEffect(() => {
    let cancelled = false;
    syncReferralRewards().then((s) => { if (!cancelled && s) setReferredCount(s.referredCount); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const copy = async () => {
    try { await copyTextToClipboard(code); setCopied(true); haptics.success(); setTimeout(() => setCopied(false), 1800); } catch { haptics.error(); }
  };

  const share = async () => {
    const nav = navigator as Navigator & { share?: (d: unknown) => Promise<void> };
    try {
      if (nav.share) { await nav.share({ text: referralShareText(), url: "https://getfasti.com" }); return; }
    } catch { /* user dismissed */ return; }
    await copy(); // no native share → copy the code as a fallback
  };

  const redeem = async () => {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    const res = await redeemReferral(entry);
    setMsg(res.ok ? { ok: true, text: `🎉 ${res.days} days of Pro unlocked!` } : { ok: false, text: res.error });
    if (res.ok) { setEntry(""); haptics.success(); } else { haptics.warning(); }
    setBusy(false);
  };

  return (
    <div className={compact ? "" : "mb-6"}>
      {!compact && <div className="text-[12px] uppercase tracking-wide font-semibold mb-2.5 px-1" style={{ color: "var(--text-dim)" }}>Invite &amp; earn</div>}
      <div className="glass rounded-3xl p-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <Gift size={18} color="var(--accent-soft)" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-bold">Give {REFERRAL_REDEEMER_DAYS} days of Pro, get {REFERRAL_REDEEMER_DAYS}</div>
            <div className="text-[12.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
              Share your code. When a friend redeems it, you both get free Pro.{referredCount > 0 ? ` ${referredCount} joined so far.` : ""}
            </div>
          </div>
        </div>

        {/* Your code */}
        <div className="flex items-center gap-2 mt-3">
          <div className="flex-1 rounded-2xl px-3 py-2.5 font-mono text-[15px] font-bold tracking-wide text-center" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>{code}</div>
          <Tap haptic="light" onClick={copy} ariaLabel="Copy code" className="w-11 h-11 rounded-2xl flex items-center justify-center glass">
            {copied ? <Check size={17} color="#4ade80" /> : <Copy size={16} />}
          </Tap>
          <Tap haptic="medium" onClick={share} ariaLabel="Share code" className="w-11 h-11 rounded-2xl flex items-center justify-center" style={{ background: "var(--grad)", color: "#fff" }}>
            <Share2 size={16} />
          </Tap>
        </div>

        {/* Redeem a friend's code */}
        <div className="flex items-center gap-2 mt-2">
          <input
            value={entry}
            onChange={(e) => setEntry(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void redeem(); } }}
            placeholder="Have a code? Enter it"
            className="flex-1 rounded-2xl px-3 py-2.5 text-[14px] outline-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
          <Tap haptic="medium" onClick={() => void redeem()} disabled={!entry.trim() || busy}
            className="px-4 py-2.5 rounded-2xl text-[13px] font-semibold"
            style={{ background: entry.trim() && !busy ? "var(--grad)" : "var(--fill-2)", color: entry.trim() && !busy ? "#fff" : "var(--text-dim)" }}>
            Redeem
          </Tap>
        </div>
        {msg && <div className="text-[12px] mt-2 px-1" style={{ color: msg.ok ? "#4ade80" : "#ffb454" }}>{msg.text}</div>}
      </div>
    </div>
  );
}
