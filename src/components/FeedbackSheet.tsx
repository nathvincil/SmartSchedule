import { useEffect, useMemo, useState } from "react";
import { Bug, CheckCircle2, Lightbulb, LogIn, MessageSquarePlus, Sparkles } from "lucide-react";
import { PrimaryButton, Sheet, Tap } from "./ui";
import { submitFeedback, type FeedbackKind } from "../lib/feedback";
import { haptics } from "../lib/haptics";
import { useT } from "../lib/useT";
import { trackAnalyticsEvent } from "../lib/analytics";

const KINDS: Array<{ id: FeedbackKind; label: string; icon: typeof Bug }> = [
  { id: "bug", label: "Bug", icon: Bug },
  { id: "improvement", label: "Improve", icon: Sparkles },
  { id: "idea", label: "Idea", icon: Lightbulb },
  { id: "general", label: "Other", icon: MessageSquarePlus },
];

function validReplyEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

export default function FeedbackSheet({
  open,
  onClose,
  signedIn,
  accountEmail,
  onRequestSignIn,
}: {
  open: boolean;
  onClose: () => void;
  signedIn: boolean;
  accountEmail?: string | null;
  onRequestSignIn?: () => void;
}) {
  const [kind, setKind] = useState<FeedbackKind>("idea");
  const t = useT();
  const [duplicateReport, setDuplicateReport] = useState(false);
  const [message, setMessage] = useState("");
  const [replyEmail, setReplyEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) return;
    setNotice("");
    setReplyEmail(accountEmail || "");
  }, [open, accountEmail]);

  const trimmed = message.trim();
  const emailOk = signedIn || !replyEmail.trim() || validReplyEmail(replyEmail);
  const canSubmit = trimmed.length >= 8 && trimmed.length <= 4000 && emailOk && !busy;
  const helper = useMemo(() => {
    if (trimmed.length > 0 && trimmed.length < 8) return "Add a little more detail so we can act on it.";
    if (!emailOk) return "Enter a valid email or leave it blank.";
    return "Please do not include passwords, payment details, or private information.";
  }, [trimmed.length, emailOk]);

  const send = async () => {
    if (!canSubmit) return;
    setBusy(true);
    setNotice("");
    try {
      await submitFeedback({
        kind,
        message: kind === "bug" && duplicateReport ? `[Duplicate calendar events] ${trimmed}` : trimmed,
        email: signedIn ? accountEmail || "" : replyEmail.trim(),
        page: "settings",
      });
      if (kind === "bug" && duplicateReport) trackAnalyticsEvent({ name: "calendar_duplicate_reported", feature: "calendar", screen: "feedback" });
      setDuplicateReport(false);
      haptics.success();
      setMessage("");
      setNotice(signedIn
        ? "Sent. This feedback is linked to your Fasti account."
        : "Sent. Thanks for helping shape Fasti.");
    } catch (error) {
      haptics.warning();
      setNotice(error instanceof Error && error.message ? error.message : "We couldn't send that feedback. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet open={open} onClose={() => { if (!busy) onClose(); }} title="Share feedback">
      <div className="space-y-4 pb-2">
        {kind === "bug" && <label className="flex items-center gap-3 min-h-11 text-sm"><input type="checkbox" checked={duplicateReport} onChange={(event) => setDuplicateReport(event.target.checked)} />{t("growth.duplicateReport")}</label>}
        <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
          Tell us what worked, what broke, or what would make your week easier.
        </p>

        {signedIn ? (
          <div className="rounded-2xl px-3.5 py-3 flex items-start gap-2.5" style={{ background: "color-mix(in srgb, #34c878 11%, var(--card))", border: "1px solid color-mix(in srgb, #34c878 31%, var(--card-border))" }}>
            <CheckCircle2 size={17} className="shrink-0 mt-0.5" color="#34c878" />
            <span className="text-[12.5px] leading-snug" style={{ color: "var(--text)" }}>
              Linked to <strong>{accountEmail || "your Fasti account"}</strong>. If your feedback helps ship a change, we can follow up and credit this account with XP and the Founding Contributor theme.
            </span>
          </div>
        ) : (
          <div className="rounded-2xl p-3.5 space-y-3" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 30%, var(--card-border))" }}>
            <div className="flex items-start gap-2.5">
              <Sparkles size={17} className="shrink-0 mt-0.5" color="var(--accent-soft)" />
              <div className="text-[12.5px] leading-snug" style={{ color: "var(--text)" }}>
                <strong>Sign in to link your feedback.</strong> If we implement it, we can follow up and reward that exact account with XP and the exclusive Founding Contributor theme.
              </div>
            </div>
            {onRequestSignIn && (
              <Tap
                haptic="medium"
                onClick={onRequestSignIn}
                className="w-full min-h-[44px] rounded-xl flex items-center justify-center gap-2 text-[13px] font-semibold"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}
              >
                <LogIn size={15} /> Sign in to link feedback
              </Tap>
            )}
            <div className="text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>
              You can still send feedback without signing in, but it cannot be matched securely to an account or receive rewards.
            </div>
          </div>
        )}

        <div className="grid grid-cols-4 gap-2" role="group" aria-label="Feedback type">
          {KINDS.map(({ id, label, icon: Icon }) => {
            const active = kind === id;
            return (
              <Tap
                key={id}
                haptic="selection"
                ariaPressed={active}
                onClick={() => setKind(id)}
                className="min-h-[58px] rounded-2xl flex flex-col items-center justify-center gap-1 text-[11px] font-semibold"
                style={{
                  background: active ? "color-mix(in srgb, var(--accent) 18%, var(--card))" : "var(--fill)",
                  border: `1px solid ${active ? "var(--accent)" : "var(--card-border)"}`,
                  color: active ? "var(--accent-soft)" : "var(--text-dim)",
                }}
              >
                <Icon size={16} />
                {label}
              </Tap>
            );
          })}
        </div>

        <label className="block">
          <span className="block text-[12px] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>What should we know?</span>
          <textarea
            value={message}
            onChange={(event) => setMessage(event.target.value.slice(0, 4000))}
            placeholder="Include what happened, what you expected, and anything that would help us reproduce it."
            rows={5}
            maxLength={4000}
            className="w-full rounded-2xl p-3 text-[14px] leading-relaxed outline-none resize-none"
            style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
          />
          <span className="mt-1.5 flex justify-between gap-3 text-[11px] leading-snug" style={{ color: "var(--text-dim)" }}>
            <span>{helper}</span>
            <span className="shrink-0 tabular-nums">{message.length}/4000</span>
          </span>
        </label>

        {!signedIn && (
          <label className="block">
            <span className="block text-[12px] font-semibold mb-2" style={{ color: "var(--text-dim)" }}>Email for a reply <span className="font-normal">(optional)</span></span>
            <input
              type="email"
              value={replyEmail}
              onChange={(event) => setReplyEmail(event.target.value.slice(0, 240))}
              inputMode="email"
              autoComplete="email"
              placeholder="you@example.com"
              className="w-full min-h-[48px] rounded-2xl px-3 text-[14px] outline-none"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
            />
          </label>
        )}

        {notice && (
          <div className="rounded-2xl px-3.5 py-3 flex gap-2.5 text-[12.5px] leading-snug" role="status" style={{ background: "color-mix(in srgb, #34c878 12%, var(--card))", border: "1px solid color-mix(in srgb, #34c878 34%, var(--card-border))", color: "var(--text)" }}>
            <CheckCircle2 size={17} className="shrink-0 mt-0.5" color="#34c878" />
            <span>{notice}</span>
          </div>
        )}

        <PrimaryButton onClick={() => void send()} disabled={!canSubmit} loading={busy}>Send feedback</PrimaryButton>
      </div>
    </Sheet>
  );
}
