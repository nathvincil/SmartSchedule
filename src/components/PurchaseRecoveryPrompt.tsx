import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { CheckCircle2, LogIn } from "lucide-react";
import { Sheet, Tap, PrimaryButton } from "./ui";
import AppleSignInButton from "./AppleSignInButton";
import { Capacitor } from "@capacitor/core";
import { consumePendingPurchaseRecoveryConflict, currentRevenueCatAppUserID, currentStoreEntitlement, rememberGuestPurchaseIdentityForRecovery, restorePurchases, type StoreEntitlement } from "../lib/billing";
import { fetchUploadAllowance, claimGuestUploadCredits, notifyUploadAllowanceChanged } from "../lib/uploadCredits";
import { authErrorMessage, signInWithApple, signInWithGoogle } from "../lib/cloudSync";
import { useT } from "../lib/useT";

const appleSignInEnabled = Capacitor.getPlatform() === "ios"
  && (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ENABLE_APPLE_SIGN_IN !== "false";
const webPlatformOnly = !Capacitor.isNativePlatform();

export default function PurchaseRecoveryPrompt({ user, identityReady }: { user: User | null; identityReady: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<"apple" | "google" | null>(null);
  const [message, setMessage] = useState("");
  const [hasPurchase, setHasPurchase] = useState(false);
  const [accountConflict, setAccountConflict] = useState(false);
  const [verificationPending, setVerificationPending] = useState(false);
  const guestId = useRef<string | null>(null);
  const guestEntitlement = useRef<StoreEntitlement | null>(null);
  const inspectionInFlight = useRef(false);
  const inspectionAgain = useRef(false);
  const forceInspectionAgain = useRef(false);
  const delayedInspections = useRef<number[]>([]);
  const promptedThisVisit = useRef(false);

  const inspect = useCallback(async (force = false) => {
    if (!webPlatformOnly || !identityReady || user || typeof window === "undefined") return;
    if (!force && promptedThisVisit.current) return;
    if (inspectionInFlight.current) {
      inspectionAgain.current = true;
      forceInspectionAgain.current ||= force;
      return;
    }
    inspectionInFlight.current = true;
    try {
      const [appUserId, entitlement, allowance] = await Promise.all([
        currentRevenueCatAppUserID(),
        currentStoreEntitlement({ forceRefresh: force }),
        fetchUploadAllowance().catch(() => null),
      ]);
      if (!appUserId?.startsWith("$RCAnonymousID:")) return;
      guestId.current = appUserId;
      guestEntitlement.current = entitlement;
      const has = !!entitlement && (entitlement.tier !== "free" || !!entitlement.ownedThemes?.length)
        || Number(allowance?.purchasedRemaining || 0) > 0;
      if (has) {
        delayedInspections.current.forEach((timer) => window.clearTimeout(timer));
        delayedInspections.current = [];
        setHasPurchase(true);
        setOpen(true);
        promptedThisVisit.current = true;
      }
    } finally {
      inspectionInFlight.current = false;
      if (inspectionAgain.current) {
        const retryForce = forceInspectionAgain.current;
        inspectionAgain.current = false;
        forceInspectionAgain.current = false;
        queueMicrotask(() => { void inspect(retryForce); });
      }
    }
  }, [identityReady, user]);

  useEffect(() => { if (webPlatformOnly) void inspect(); }, [inspect]);
  useEffect(() => {
    if (!webPlatformOnly) return;
    const onPurchase = () => {
      promptedThisVisit.current = false;
      void inspect(true);
      // Consumable credits arrive through the server webhook, which can lag
      // behind the store's purchase-completed callback.
      delayedInspections.current.forEach((timer) => window.clearTimeout(timer));
      delayedInspections.current = [1500, 5000, 15000].map((delay) => window.setTimeout(() => void inspect(true), delay));
    };
    const onConflict = () => { if (consumePendingPurchaseRecoveryConflict()) setAccountConflict(true); };
    const retry = () => { void inspect(); };
    window.addEventListener("fasti-anonymous-purchase-completed", onPurchase);
    window.addEventListener("fasti-purchase-recovery-account-conflict", onConflict);
    onConflict();
    window.addEventListener("focus", retry);
    window.addEventListener("online", retry);
    document.addEventListener("visibilitychange", retry);
    return () => {
      delayedInspections.current.forEach((timer) => window.clearTimeout(timer));
      delayedInspections.current = [];
      window.removeEventListener("fasti-anonymous-purchase-completed", onPurchase);
      window.removeEventListener("fasti-purchase-recovery-account-conflict", onConflict);
      window.removeEventListener("focus", retry);
      window.removeEventListener("online", retry);
      document.removeEventListener("visibilitychange", retry);
    };
  }, [inspect]);

  const connect = async (which: "apple" | "google") => {
    if (busy) return;
    setBusy(true);
    setProvider(which);
    setMessage("");
    try {
      const sourceId = guestId.current || await currentRevenueCatAppUserID();
      if (!guestEntitlement.current) guestEntitlement.current = await currentStoreEntitlement({ forceRefresh: true });
      rememberGuestPurchaseIdentityForRecovery(sourceId);
      const account = which === "apple" ? await signInWithApple() : await signInWithGoogle();
      if (sourceId?.startsWith("$RCAnonymousID:")) {
        await claimGuestUploadCredits(sourceId);
        notifyUploadAllowanceChanged();
      }
      const restored = await restorePurchases({ appUserID: account.uid });
      if (restored.error) throw new Error(restored.error);
      if (restored.entitlement) {
        const { useStore } = await import("../lib/store");
        useStore.getState().applyStoreEntitlement(restored.entitlement);
      }
      const sourceEntitlement = guestEntitlement.current;
      const recoveredEntitlement = restored.entitlement;
      const sourceTierRank = sourceEntitlement?.tier === "pro" ? 2 : sourceEntitlement?.tier === "plus" ? 1 : 0;
      const recoveredTierRank = recoveredEntitlement?.tier === "pro" ? 2 : recoveredEntitlement?.tier === "plus" ? 1 : 0;
      const missingTheme = (sourceEntitlement?.ownedThemes || []).some((theme) => !(recoveredEntitlement?.ownedThemes || []).includes(theme));
      if (sourceTierRank > recoveredTierRank || missingTheme) {
        setMessage(t("billing.recovery.unconfirmed"));
        setHasPurchase(true);
        setVerificationPending(true);
        return;
      }
      setMessage(t("billing.recovery.connected"));
      setHasPurchase(false);
      window.setTimeout(() => setOpen(false), 1600);
    } catch (error) {
      setMessage(error instanceof Error ? (error.message.startsWith("auth/") ? authErrorMessage(error, which) : error.message) : "We couldn't connect this purchase. Please try again.");
    } finally {
      setBusy(false);
      setProvider(null);
    }
  };

  const retryVerification = async () => {
    if (!user || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const restored = await restorePurchases({ appUserID: user.uid });
      if (restored.error) throw new Error(restored.error);
      if (restored.entitlement) {
        const { useStore } = await import("../lib/store");
        useStore.getState().applyStoreEntitlement(restored.entitlement);
      }
      const sourceEntitlement = guestEntitlement.current;
      const sourceTierRank = sourceEntitlement?.tier === "pro" ? 2 : sourceEntitlement?.tier === "plus" ? 1 : 0;
      const recoveredTierRank = restored.entitlement?.tier === "pro" ? 2 : restored.entitlement?.tier === "plus" ? 1 : 0;
      const missingTheme = (sourceEntitlement?.ownedThemes || []).some((theme) => !(restored.entitlement?.ownedThemes || []).includes(theme));
      if (sourceTierRank > recoveredTierRank || missingTheme) {
        setMessage(t("billing.recovery.retryUnconfirmed"));
        return;
      }
      setMessage(t("billing.recovery.confirmed"));
      setVerificationPending(false);
      setHasPurchase(false);
      window.setTimeout(() => setOpen(false), 1200);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "We couldn't sync this purchase yet. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!webPlatformOnly) return null;

  return (
    <Sheet open={accountConflict || verificationPending || (open && !user)} onClose={() => {
      delayedInspections.current.forEach((timer) => window.clearTimeout(timer));
      delayedInspections.current = [];
      setOpen(false);
      setAccountConflict(false);
      setVerificationPending(false);
    }} title={accountConflict ? t("billing.recovery.conflictTitle") : verificationPending ? t("billing.recovery.confirmTitle") : t("billing.recovery.title")}>
      <div className="space-y-4 pb-1">
        <div className="flex gap-3 items-start">
          <CheckCircle2 size={20} className="shrink-0 mt-0.5" color="var(--accent-soft)" />
          <p className="text-[13.5px] leading-relaxed" style={{ color: "var(--text-dim)" }}>
            {accountConflict ? t("billing.recovery.conflictBody") : verificationPending ? t("billing.recovery.confirmBody") : hasPurchase ? t("billing.recovery.found") : t("billing.recovery.connect")}
          </p>
        </div>
        {message && <p role="status" className="text-[12px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{message}</p>}
        {verificationPending && <PrimaryButton disabled={busy} onClick={() => void retryVerification()}>{busy ? t("billing.recovery.checking") : t("billing.recovery.retry")}</PrimaryButton>}
        {!accountConflict && !verificationPending && appleSignInEnabled && <AppleSignInButton label={t("billing.recovery.apple")} disabled={busy} loading={provider === "apple"} onClick={() => void connect("apple")} />}
        {!accountConflict && !verificationPending && <PrimaryButton disabled={busy} onClick={() => void connect("google")}>
          <span className="inline-flex items-center gap-2"><LogIn size={15} /> {provider === "google" ? t("billing.recovery.connecting") : t("billing.recovery.google")}</span>
        </PrimaryButton>}
        <Tap disabled={busy} onClick={() => {
          delayedInspections.current.forEach((timer) => window.clearTimeout(timer));
          delayedInspections.current = [];
          setOpen(false);
          setAccountConflict(false);
        }} className="w-full text-center py-2 text-[13px] font-semibold" style={{ color: "var(--text-dim)" }}>
          {t("billing.recovery.later")}
        </Tap>
      </div>
    </Sheet>
  );
}
