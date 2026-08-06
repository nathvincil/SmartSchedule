import { useEffect, useRef, useState } from "react";
import { Sheet, Tap } from "./ui";
import ReferralCard from "./ReferralCard";
import { useT } from "../lib/useT";
import { trackReferralPromptOutcome, type ReferralPromptTarget } from "../lib/referralPrompt";
import { REFERRAL_REDEEMER_DAYS } from "../lib/referral";

type ReferralPromptEvent = CustomEvent<{ target?: ReferralPromptTarget }>;

export default function ReferralPrompt() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const targetRef = useRef<ReferralPromptTarget>("healthy_week");

  useEffect(() => {
    const onPrompt = (event: Event) => {
      const target = (event as ReferralPromptEvent).detail?.target;
      if (target) targetRef.current = target;
      setOpen(true);
    };
    window.addEventListener("fasti:referral-prompt", onPrompt);
    return () => window.removeEventListener("fasti:referral-prompt", onPrompt);
  }, []);

  const dismiss = () => {
    trackReferralPromptOutcome("dismissed", targetRef.current);
    setOpen(false);
  };

  const accept = (action: "copy" | "share") => {
    trackReferralPromptOutcome(action === "share" ? "shared" : "copied", targetRef.current);
    setOpen(false);
  };

  return (
    <Sheet open={open} onClose={dismiss} title={t("referral.prompt.title")}>
      <p className="text-[13.5px] leading-relaxed mb-4" style={{ color: "var(--text-dim)" }}>{t("referral.prompt.body", { days: REFERRAL_REDEEMER_DAYS })}</p>
      <ReferralCard onInviteAction={accept} />
      <Tap haptic="light" onClick={dismiss} className="w-full text-center py-2 text-[13px] font-semibold" style={{ color: "var(--text-dim)" }}>
        {t("referral.prompt.notNow")}
      </Tap>
    </Sheet>
  );
}
