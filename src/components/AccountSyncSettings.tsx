import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import type { User } from "firebase/auth";
import dayjs from "dayjs";
import { AlertTriangle, Cloud, Download, LogIn, LogOut, RefreshCw, Upload, Lock, Trash2 } from "lucide-react";
import { firebaseReady } from "../lib/firebase";
import { authErrorMessage, deleteCloudAccount, pullCloudState, pushLocalState, signInWithApple, signInWithGoogle, signOutCloud, watchCloudUser, watchSyncStatus, type CloudSyncStatus } from "../lib/cloudSync";
import { hydrateSignedInAccount } from "../lib/accountHydration";
import { useStore } from "../lib/store";
import { TIERS } from "../lib/tiers";
import { isOwnerDebugEmail } from "../lib/debugEntitlement";
import { friendlyApiError } from "../lib/apiErrors";
import Paywall from "./Paywall";
import { PrimaryButton, Tap } from "./ui";
import { useT } from "../lib/useT";
import { haptics } from "../lib/haptics";
import AppleSignInButton from "./AppleSignInButton";

const appleSignInEnabled =
  Capacitor.getPlatform() === "ios" &&
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_ENABLE_APPLE_SIGN_IN !== "false";

export default function AccountSyncSettings() {
  const t = useT();
  const tier = useStore((s) => s.tier);
  const knownStoreCloudSync = useStore((s) =>
    !!s.subscription &&
    s.subscription.source === "store" &&
    (s.subscription.status === "active" || s.subscription.status === "cancelled")
  );
  const [paywall, setPaywall] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const locked = !TIERS[tier].limits.cloudSync && !knownStoreCloudSync && !isOwnerDebugEmail(user?.email);
  const [busy, setBusy] = useState<"apple" | "google" | "out" | "push" | "pull" | "delete" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState("");
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>({ active: false, syncing: false, paused: false });
  const syncConflict = syncStatus.paused && syncStatus.message === "Sync conflict";
  const syncAttention = syncConflict || !!syncStatus.error;
  const syncTitle = syncConflict ? t("sync.conflict") : syncStatus.error ? t("sync.error") : syncStatus.syncing ? t("sync.syncing") : t("sync.realtime");
  const syncSubtitle = syncConflict
    ? t("sync.conflictSub")
    : syncStatus.error
      ? syncStatus.error
      : syncStatus.lastSyncedAt
        ? t("sync.lastSynced", { when: dayjs(syncStatus.lastSyncedAt).format("MMM D, h:mm A") })
        : t("sync.waiting");
  const visibleMessage = syncConflict && /sync conflict|cloud changed/i.test(message) ? "" : message;

  useEffect(() => watchCloudUser(setUser), []);
  useEffect(() => watchSyncStatus(setSyncStatus), []);

  const run = async (kind: typeof busy, fn: () => Promise<unknown>, ok: string) => {
    if (busy) return;
    setBusy(kind);
    setMessage("");
    try {
      await fn();
      setMessage(ok);
      haptics.success();
    } catch (err) {
      setMessage(kind === "apple" || kind === "google" ? authErrorMessage(err, kind) : friendlyApiError(err, t));
      haptics.error();
    } finally {
      setBusy(null);
    }
  };

  const signIn = async (provider: "apple" | "google") => {
    const user = provider === "apple" ? await signInWithApple() : await signInWithGoogle();
    const hydration = await hydrateSignedInAccount(user);
    if (hydration.cloudError) throw hydration.cloudError;
  };

  return (
    <div id="settings-section-account" className="mb-6">
      <div className="text-[12px] uppercase tracking-wide font-semibold mb-2.5 px-1" style={{ color: "var(--text-dim)" }}>{t("sync.title")}</div>
      <div className="glass rounded-3xl p-4 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <Cloud size={19} color="var(--accent-soft)" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold">{user ? user.displayName || user.email : t("sync.signedOut")}</div>
            <div className="text-[12px]" style={{ color: "var(--text-dim)" }}>
              {!firebaseReady
                ? t("sync.missing")
                : locked
                  ? user
                    ? t("sync.connectedUpgrade")
                    : t("sync.signInUpgrade")
                  : t("sync.realtimeSub")}
            </div>
          </div>
        </div>

        {!user ? (
          <div className="mx-auto w-full max-w-[375px] space-y-2">
            {appleSignInEnabled && (
              <AppleSignInButton
                label={t("sync.signInApple")}
                disabled={!firebaseReady || !!busy}
                loading={busy === "apple"}
                onClick={() => void run("apple", () => signIn("apple"), t("sync.signedIn"))}
              />
            )}
            <Tap haptic="medium" disabled={!firebaseReady || !!busy} onClick={() => run("google", () => signIn("google"), t("sync.signedIn"))}
              className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-2"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)", opacity: !firebaseReady || busy ? 0.55 : 1 }}>
              <LogIn size={16} /> {t("sync.signInGoogle")}
            </Tap>
          </div>
        ) : (
          <>
            {locked ? (
              <>
                <div className="rounded-2xl p-3.5 flex items-start gap-3" style={{ background: "rgba(255,180,84,0.12)", border: "1px solid rgba(255,180,84,0.35)" }}>
                  <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "rgba(255,180,84,0.16)" }}>
                    <Lock size={15} color="#ffb454" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="text-[13px] font-semibold">{t("sync.locked")}</div>
                      <span
                        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em]"
                        style={{ background: "rgba(255,180,84,0.18)", color: "#ffb454", border: "1px solid rgba(255,180,84,0.35)" }}
                      >
                        <Lock size={10} /> {TIERS.plus.name}
                      </span>
                    </div>
                    <div className="text-[11.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
                      {t("sync.lockedSub")}
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <PrimaryButton onClick={() => { setPaywall(true); haptics.warning(); }}>
                    <span className="inline-flex items-center gap-2"><Lock size={15} /> {t("sync.unlock", { tier: TIERS.plus.name })}</span>
                  </PrimaryButton>
                  <Tap haptic="heavy" disabled={!!busy} onClick={() => run("out", signOutCloud, t("sync.signedOut"))}
                    className="w-full py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b", opacity: busy ? 0.6 : 1 }}>
                    <LogOut size={14} /> {t("sync.signOut")}
                  </Tap>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-2xl p-3 flex items-center gap-3" style={{ background: syncAttention ? "rgba(255,180,84,0.12)" : "var(--fill)", border: `1px solid ${syncAttention ? "rgba(255,180,84,0.35)" : "var(--card-border)"}` }}>
                  <div className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: "var(--fill-2)" }}>
                    {syncAttention ? <AlertTriangle size={15} color="#ffb454" /> : <RefreshCw size={15} color="var(--accent-soft)" className={syncStatus.syncing ? "animate-spin" : ""} />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[13px] font-semibold">{syncTitle}</div>
                    <div className="text-[11.5px] truncate" style={{ color: "var(--text-dim)" }}>
                      {syncSubtitle}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Tap haptic="medium" disabled={!!busy || syncConflict} onClick={() => run("push", () => pushLocalState(user), t("sync.pushed"))}
                    className="py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)", opacity: busy || syncConflict ? 0.6 : 1 }}>
                    <Upload size={14} /> {t("sync.syncNow")}
                  </Tap>
                  <Tap haptic="medium" disabled={!!busy} onClick={() => run("pull", () => pullCloudState(user), t("sync.pulled"))}
                    className="py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)", opacity: busy ? 0.6 : 1 }}>
                    <Download size={14} /> {t("sync.download")}
                  </Tap>
                  <Tap haptic="heavy" disabled={!!busy} onClick={() => run("out", signOutCloud, t("sync.signedOut"))}
                    className="col-span-2 py-3 rounded-2xl text-[13px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b", opacity: busy ? 0.6 : 1 }}>
                    <LogOut size={14} /> {t("sync.signOut")}
                  </Tap>
                </div>
              </>
            )}

            {/* Permanent account deletion (App Store / Play requirement) */}
            {!confirmDelete ? (
              <Tap haptic="medium" onClick={() => setConfirmDelete(true)}
                className="w-full text-center text-[12px] font-medium pt-1" style={{ color: "var(--text-dim)" }}>
                {t("sync.deleteAccount")}
              </Tap>
            ) : (
              <div className="rounded-2xl p-3 space-y-2.5" style={{ background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.3)" }}>
                <div className="flex items-start gap-2">
                  <AlertTriangle size={15} color="#ff6b6b" className="shrink-0 mt-0.5" />
                  <div className="text-[12.5px] leading-snug" style={{ color: "var(--text)" }}>{t("sync.deleteWarn")}</div>
                </div>
                <div className="flex gap-2">
                  <Tap haptic="light" onClick={() => setConfirmDelete(false)}
                    className="flex-1 py-2.5 rounded-xl text-[13px] font-semibold text-center" style={{ background: "var(--fill)", color: "var(--text-dim)" }}>
                    {t("common.cancel")}
                  </Tap>
                  <Tap haptic="heavy" disabled={!!busy} onClick={() => { setConfirmDelete(false); run("delete", deleteCloudAccount, t("sync.deleted")); }}
                    className="flex-1 py-2.5 rounded-xl text-[13px] font-bold text-center flex items-center justify-center gap-1.5" style={{ background: "#ff6b6b", color: "#fff", opacity: busy === "delete" ? 0.6 : 1 }}>
                    <Trash2 size={14} /> {t("sync.deleteConfirm")}
                  </Tap>
                </div>
              </div>
            )}
          </>
        )}

        {visibleMessage && <div className="text-[11.5px] text-center" style={{ color: "var(--text-dim)" }}>{visibleMessage}</div>}
      </div>
      <Paywall open={paywall} onClose={() => setPaywall(false)} highlight="plus" source="account_sync_settings" context="cloudSync" />
    </div>
  );
}
