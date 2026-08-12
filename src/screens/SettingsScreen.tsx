import { useEffect, useState } from "react";
import type { User } from "firebase/auth";
import { AnimatePresence, motion } from "motion/react";
import dayjs from "dayjs";
import { Sun, Moon, Smartphone, Check, Lock, ChevronRight, ChevronDown, RefreshCw, XCircle, Shield, FileText, Info, LifeBuoy, UserX, GraduationCap, UsersRound, Cake, Globe2, ThumbsUp, AlertTriangle, Trash2, Volume2, type LucideIcon } from "lucide-react";
import { useStore } from "../lib/store";
import { useT } from "../lib/useT";
import { LANGS, LANG_META, type Lang } from "../lib/i18n";
import { ALL_ACCENTS, ACCENT_META, TIERS, accentUnlocked, type Accent, type Tier } from "../lib/tiers";
import { PrimaryButton, Sheet, Tap, spring } from "../components/ui";
import Paywall from "../components/Paywall";
import NotificationSettings from "../components/NotificationSettings";
import ReferralCard from "../components/ReferralCard";
import PermissionsSettings from "../components/PermissionsSettings";
import CalendarSyncSettings from "../components/CalendarSyncSettings";
import AccountSyncSettings from "../components/AccountSyncSettings";
import SocialProfileSettings from "../components/SocialProfileSettings";
import ClassScheduleSettings from "../components/ClassScheduleSettings";
import PomodoroSettings from "../components/PomodoroSettings";
import GuideCenter from "../components/tour/GuideCenter";
import { useTour } from "../lib/tour/controller";
import { settingsSectionForTourAnchor } from "../lib/tour/flows";
import { haptics } from "../lib/haptics";
import { soundFeedback } from "../lib/soundFeedback";
import { billingMode, getBillingDiagnostics, manageSubscription, type BillingDiagnostics } from "../lib/billing";
import { deleteCloudAccount, resetLocalAndCloudData, watchCloudUser } from "../lib/cloudSync";
import { isOwnerDebugEmail, setDebugBillingTier } from "../lib/debugEntitlement";
import { friendlyApiError } from "../lib/apiErrors";
import { firebaseReady } from "../lib/firebase";
import { detectRegionFromLocation, regionLabel } from "../lib/region";
import type { PaywallContext } from "../lib/paywallContext";

// Debug tier switcher visibility: on in dev, or when VITE_DEBUG_TIERS=true in .env.local.
// Leave it unset for App Store / Play release builds.
const META_ENV = (import.meta as unknown as { env?: Record<string, string | undefined> & { DEV?: boolean } }).env || {};
const DEBUG_TIERS = !!META_ENV.DEV || META_ENV.VITE_DEBUG_TIERS === "true";
const APP_VERSION = (META_ENV.VITE_APP_VERSION as string) || "1.7.3";
const SHOW_BILLING_DIAGNOSTICS = DEBUG_TIERS || META_ENV.VITE_DEBUG_BILLING === "true";
const VISIBLE_ACCENT_COUNT = 6;
export default function SettingsScreen() {
  const t = useT();
  const {
    tier, language, themeMode, accent, events, mapsProvider, subscription,
    goals, bottomTabs, userProfile, sharingConfig,
    soundEffectsEnabled, languageAuto,
    setLanguage, setLanguageAuto, setThemeMode, setAccent, setMapsProvider, setSoundEffectsEnabled, changeInterval, cancelSubscription, freshUsage, setGoals, setTier, setBottomTabs, setUserProfile,
  } = useStore();
  const usage = freshUsage();
  const limits = TIERS[tier].limits;
  const [paywall, setPaywall] = useState(false);
  const [paywallContext, setPaywallContext] = useState<PaywallContext | undefined>(undefined);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [resetting, setResetting] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteMsg, setDeleteMsg] = useState("");
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [debugTierBusy, setDebugTierBusy] = useState<Tier | null>(null);
  const [debugTierMsg, setDebugTierMsg] = useState("");
  const [moreThemesOpen, setMoreThemesOpen] = useState(false);
  const signedIn = !!cloudUser;
  const ownerDebug = isOwnerDebugEmail(cloudUser?.email);
  const showTierSwitcher = DEBUG_TIERS || ownerDebug;
  const pinnedAccents = ALL_ACCENTS.slice(0, VISIBLE_ACCENT_COUNT);
  const moreAccents = ALL_ACCENTS.slice(VISIBLE_ACCENT_COUNT);
  const selectedMoreAccent = moreAccents.includes(accent);
  const visibleAccents = moreThemesOpen
    ? ALL_ACCENTS
    : selectedMoreAccent
      ? [...pinnedAccents.slice(0, VISIBLE_ACCENT_COUNT - 1), accent]
      : pinnedAccents;

  const fmtLimit = (n: number) => (n < 0 ? t("settings.unlimited") : String(n));
  const confirmCancel = () => {
    cancelSubscription(cancelReason);
    setCancelReason("");
    setCancelOpen(false);
    haptics.warning();
  };
  const storeManagedSubscription = subscription?.source === "store" || billingMode() === "revenuecat";
  const subscriptionIsPaidStoreAccess = !!subscription && subscription.source === "store" && tier !== "free";
  const subscriptionHasFutureDate = !!subscription && subscription.renewsAt > Date.now();
  const subscriptionStatusText = !subscription
    ? ""
    : subscription.status === "cancelled" && subscriptionHasFutureDate
      ? t("billing.cancelsOn", { date: dayjs(subscription.renewsAt).format("MMM D, YYYY") })
      : subscription.status === "cancelled" && subscriptionIsPaidStoreAccess
        ? t("billing.storeActive")
        : subscription.status === "cancelled"
          ? t("billing.cancelled")
          : subscriptionHasFutureDate
            ? t("billing.renews", { date: dayjs(subscription.renewsAt).format("MMM D, YYYY") })
            : subscriptionIsPaidStoreAccess
              ? t("billing.storeActive")
              : t("billing.renews", { date: dayjs(subscription.renewsAt).format("MMM D, YYYY") });
  const openSubscriptionManagement = async () => {
    const opened = await manageSubscription();
    if (!opened) { setPaywallContext(undefined); setPaywall(true); }
  };
  const changeBillingInterval = () => {
    if (storeManagedSubscription) {
      void openSubscriptionManagement();
      return;
    }
    if (!subscription) return;
    changeInterval(subscription.interval === "yearly" ? "monthly" : "yearly");
    haptics.impact("light");
  };
  const beginCancel = () => {
    if (storeManagedSubscription) {
      void openSubscriptionManagement();
      return;
    }
    setCancelOpen(true);
  };
  const resetAllData = async () => {
    if (resetting || !confirm(t("settings.resetData") + "?")) return;
    setResetting(true);
    try {
      await resetLocalAndCloudData();
      haptics.warning();
    } catch {
      haptics.error();
    } finally {
      setResetting(false);
    }
  };

  useEffect(() => watchCloudUser(setCloudUser), []);

  // Backfill region for users who completed onboarding before automatic
  // detection existed. This never prompts; it uses an existing location grant
  // or the device locale and leaves the value empty only when neither is known.
  useEffect(() => {
    if (userProfile.region) return;
    let cancelled = false;
    detectRegionFromLocation().then((result) => {
      if (!cancelled && result.region) setUserProfile({ region: result.region });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [setUserProfile, userProfile.region]);

  // Permanent, in-app account + data deletion (App Store / Play requirement: must be
  // initiable in-app, not via a web link). Deletes the cloud account when signed in,
  // then wipes everything on this device and drops back to onboarding.
  const deleteEverything = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteMsg("");
    try {
      if (firebaseReady && signedIn) {
        await deleteCloudAccount();
      }
      await resetLocalAndCloudData();
      haptics.success();
      // store.reset() set onboarded=false → the app unmounts Settings into onboarding.
    } catch (err) {
      setDeleteMsg(friendlyApiError(err, t));
      haptics.error();
      setDeleting(false);
    }
  };

  const planPrice = tier === "free" ? null : (subscription?.interval === "yearly" ? TIERS[tier].priceYearly : TIERS[tier].priceMonthly);
  const toggleDockTab = (id: "courses" | "people") => {
    const next = bottomTabs.includes(id) ? bottomTabs.filter((tab) => tab !== id) : [...bottomTabs, id];
    setBottomTabs(next);
    haptics.selection();
  };
  const switchDebugTier = async (nextTier: Tier) => {
    if (debugTierBusy) return;
    setDebugTierMsg("");
    if (ownerDebug && cloudUser) {
      setDebugTierBusy(nextTier);
      try {
        const status = await setDebugBillingTier(nextTier, cloudUser);
        setTier(status.tier);
        setDebugTierMsg(`Server debug tier: ${TIERS[status.tier].name}`);
        haptics.success();
      } catch (err) {
        setDebugTierMsg(friendlyApiError(err, t));
        haptics.error();
      } finally {
        setDebugTierBusy(null);
      }
      return;
    }
    setTier(nextTier);
    haptics.success();
  };

  return (
    <div className="app-page app-page-wide">
      <div className="mb-6">
        <h1 className="text-[28px] font-bold tracking-tight leading-none">{t("settings.title")}</h1>
        <p className="text-[13px] mt-1.5" style={{ color: "var(--text-dim)" }}>{t("settings.subtitle")}</p>
      </div>

      {/* Account / plan hero */}
      <Section id="subscription" title={t("settings.subscription")}>
        <Tap haptic="light" data-tour="tour-settings-subscription-card" onClick={() => { setPaywallContext(undefined); setPaywall(true); }} className="w-full">
          <div className="relative overflow-hidden rounded-[28px] p-5" style={{ background: "var(--grad)" }}>
            <div className="absolute -right-8 -top-10 w-36 h-36 rounded-full" style={{ background: "rgba(255,255,255,0.14)" }} />
            <div className="relative flex items-center gap-3.5">
              <div className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0 text-2xl font-black text-white" style={{ background: "rgba(255,255,255,0.22)", boxShadow: "inset 0 1px 0 rgba(255,255,255,0.25)" }}>
                {TIERS[tier].name.charAt(0)}
              </div>
              <div className="flex-1 min-w-0 text-left">
                <div className="text-[11px] uppercase tracking-[0.14em] font-bold" style={{ color: "rgba(255,255,255,0.82)" }}>
                  {t("settings.currentPlan")}
                </div>
                <div className="text-[22px] font-bold text-white leading-tight">{TIERS[tier].name}</div>
                {planPrice && <div className="text-[12.5px]" style={{ color: "rgba(255,255,255,0.85)" }}>{planPrice}{subscription?.interval === "yearly" ? t("settings.perYear") : t("settings.perMonth")}</div>}
              </div>
            </div>
            <div className="relative mt-4 flex items-center justify-center gap-1.5 py-2.5 rounded-2xl text-[13px] font-bold text-white" style={{ background: "rgba(255,255,255,0.18)" }}>
              {tier === "free" ? t("settings.upgrade") : t("settings.manage")} <ChevronRight size={15} />
            </div>
          </div>
        </Tap>

        {/* billing details */}
        {subscription && (
          <div className="glass rounded-3xl p-4 mt-3">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-semibold">
                  {t(subscription.interval === "yearly" ? "billing.billedYearly" : "billing.billedMonthly")}
                </div>
                <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>
                  {subscriptionStatusText}
                </div>
              </div>
              <span className="text-[15px] font-bold">{subscription.interval === "yearly" ? TIERS[subscription.tier].priceYearly : TIERS[subscription.tier].priceMonthly}</span>
            </div>
            {subscription.status === "active" && (
              <div className="flex gap-2 mt-3">
                <Tap haptic="light" onClick={changeBillingInterval}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <RefreshCw size={13} /> {t(subscription.interval === "yearly" ? "billing.switchMonthly" : "billing.switchYearly")}
                </Tap>
                <Tap haptic="heavy" onClick={beginCancel}
                  className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-[12.5px] font-semibold" style={{ background: "rgba(255,80,80,0.1)", color: "#ff6b6b" }}>
                  <XCircle size={13} /> {t("billing.cancel")}
                </Tap>
              </div>
            )}
          </div>
        )}

        {tier === "free" && events.length > 0 && (
          <div className="glass rounded-3xl p-4 mt-3 flex items-start gap-3" style={{ border: "1px solid color-mix(in srgb, var(--accent) 28%, transparent)" }}>
            <div className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 14%, transparent)" }}>
              <Shield size={16} color="var(--accent-soft)" />
            </div>
            <div className="min-w-0">
              <div className="text-[13.5px] font-bold">{t("settings.scheduleStays")}</div>
              <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
                Downgrading only locks Plus/Pro-only actions. Existing events, imports, course links, and notes remain saved on this device.
              </div>
            </div>
          </div>
        )}

        {/* usage meters */}
        <div className="glass rounded-3xl p-4 mt-3 space-y-3.5">
          <div className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>
            {t("settings.usage")}
          </div>
          <Meter label={t("settings.uploadsUsed")} used={usage.uploads} limit={limits.uploadsPerMonth} fmtLimit={fmtLimit} />
          <Meter label={t("settings.aiUsed")} used={usage.aiAsks} limit={limits.aiAsksPerMonth} fmtLimit={fmtLimit} />
          <Meter label={t("settings.eventsUsed")} used={events.length} limit={limits.activeEvents} fmtLimit={fmtLimit} />
        </div>
      </Section>

      {/* Developer-only tier switcher. In production, only the owner debug account sees
          the server-backed version; dev builds still get the local override. */}
      {showTierSwitcher && (
        <Section id="devTierOverride" title={ownerDebug ? "Owner · Subscription tester" : "Developer · Tier override"}>
          <div className="glass rounded-3xl p-3">
            <div className="flex gap-2">
              {(["free", "plus", "pro"] as Tier[]).map((tt) => {
                const active = tier === tt;
                return (
                  <Tap key={tt} haptic="selection" disabled={!!debugTierBusy} onClick={() => { void switchDebugTier(tt); }}
                    className="flex-1 py-2.5 rounded-2xl text-[13px] font-semibold capitalize"
                    style={{ background: active ? "var(--grad)" : "var(--fill)", color: active ? "#fff" : "var(--text-dim)", border: "1px solid var(--card-border)", opacity: debugTierBusy && debugTierBusy !== tt ? 0.55 : 1 }}>
                    {debugTierBusy === tt ? "Saving..." : TIERS[tt].name}
                  </Tap>
                );
              })}
            </div>
            <p className="text-[11px] mt-2 px-1" style={{ color: "var(--text-dim)" }}>
              {ownerDebug
                ? "Saved on the server for this account. Web access and cloud sync stay available while you test Free, Plus, or Pro."
                : "Debug only — bypasses billing. Hidden in release builds (unset VITE_DEBUG_TIERS)."}
            </p>
            {debugTierMsg && (
              <p className="text-[11px] mt-2 px-1" style={{ color: debugTierMsg.includes("Could not") || debugTierMsg.includes("failed") ? "#ff9b9b" : "var(--accent-soft)" }}>
                {debugTierMsg}
              </p>
            )}
          </div>
        </Section>
      )}

      {/* Invite & earn (referral) */}
      <Section id="referral" title={t("settings.inviteEarn")}>
        <ReferralCard />
      </Section>

      {/* Access / permissions */}
      <PermissionsSettings />

      {/* Notifications */}
      <NotificationSettings />

      {/* Device calendar sync */}
      <CalendarSyncSettings />

      {/* Guides — replay any interactive walkthrough */}
      <Section id="guide" title="Guide" tourAnchor="tour-settings-guide">
        <GuideCenter />
      </Section>

      {/* Bottom bar */}
      <Section id="bottomBar" title={t("settings.bottomBar")}>
        <div data-tour="tour-settings-bottom-bar-toggle">
          <Group>
            <DockToggleRow
              icon={GraduationCap}
              color="#5b8cff"
              label={t("settings.courseHub")}
              sub={t("settings.courseHubSub")}
              active={bottomTabs.includes("courses")}
              onClick={() => toggleDockTab("courses")}
            />
            {sharingConfig?.sharing.enabled && (
              <>
                <RowDivider />
                <DockToggleRow
                  icon={UsersRound}
                  color="#a78bfa"
                  label={t("nav.people")}
                  sub={t("settings.peopleTabSub")}
                  active={bottomTabs.includes("people")}
                  onClick={() => toggleDockTab("people")}
                />
              </>
            )}
          </Group>
        </div>
      </Section>

      {/* Account sync */}
      <AccountSyncSettings />

      {sharingConfig?.sharing.enabled && signedIn && (
        <Section id="socialProfile" title={t("people.profile.title")}>
          <SocialProfileSettings user={cloudUser} />
        </Section>
      )}

      {/* Presets */}
      <Section id="classSchedules" title={t("schedule.title")}>
        <ClassScheduleSettings />
      </Section>

      <Section id="focusTimer" title={t("pomodoro.settingsSection")}>
        <PomodoroSettings />
      </Section>

      {/* Presets */}
      <Section id="presets" title={t("settings.presets")}>
        <div className="glass rounded-3xl p-4 space-y-4">
          <div>
            <div className="text-[14px] font-semibold">{t("settings.presetsTitle")}</div>
            <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>{t("settings.presetsSub")}</div>
          </div>
          <NumberField label={t("onboard.sleepTarget")} value={goals.sleepTarget} suffix="h" step={0.5} onChange={(sleepTarget) => setGoals({ sleepTarget })} />
          <NumberField label={t("onboard.studyTarget")} value={goals.studyTarget} suffix="h" step={1} onChange={(studyTarget) => setGoals({ studyTarget })} />
          <NumberField label={t("onboard.maxWorkHours")} value={goals.maxWorkHours} suffix="h" step={1} onChange={(maxWorkHours) => setGoals({ maxWorkHours })} />
          <NumberField label={t("onboard.commuteBuffer")} value={goals.commuteBuffer} suffix="m" step={5} onChange={(commuteBuffer) => setGoals({ commuteBuffer })} />
        </div>
      </Section>

      {/* Personalization */}
      <Section id="personalization" title="Personalization">
        <div className="glass rounded-3xl p-4 space-y-4">
          <div>
            <div className="text-[14px] font-semibold">{t("settings.birthdayRegion")}</div>
            <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>
              Optional, used only for birthday and regional holiday greetings.
            </div>
          </div>
          <ProfileField
            icon={Cake}
            color="#f472b6"
            label="Birthday"
            type="date"
            value={userProfile.birthday || ""}
            onChange={(birthday) => setUserProfile({ birthday })}
          />
          <ProfileRegionField value={userProfile.region || ""} onChange={(region) => setUserProfile({ region })} />
        </div>
      </Section>

      {/* Appearance */}
      <Section id="appearance" title={t("settings.appearance")}>
        <div className="glass rounded-3xl p-4">
          <div className="text-[13px] font-semibold mb-3">{t("settings.mode")}</div>
          <div className="flex gap-2 p-1 rounded-2xl mb-5" style={{ background: "var(--fill)" }}>
            {(["light", "dark", "system"] as const).map((m) => {
              const active = themeMode === m;
              const Icon = m === "light" ? Sun : m === "dark" ? Moon : Smartphone;
              return (
                <Tap key={m} haptic="selection" onClick={() => { setThemeMode(m); haptics.impact("light"); }}
                  className="flex-1 relative py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-[13px] font-semibold">
                  {active && <motion.div layoutId="mode-pill" className="absolute inset-0 rounded-xl" style={{ background: "var(--grad)" }} transition={spring} />}
                  <Icon size={15} className="relative z-10" color={active ? "#fff" : "var(--text-dim)"} />
                  <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{t(`settings.${m}`)}</span>
                </Tap>
              );
            })}
          </div>

          <div className="flex items-center justify-between gap-3 mb-3">
            <div className="text-[13px] font-semibold">{t("settings.accent")}</div>
            {moreAccents.length > 0 && (
              <Tap
                haptic="selection"
                ariaExpanded={moreThemesOpen}
                onClick={() => setMoreThemesOpen((open) => !open)}
                className="h-8 px-3 rounded-full flex items-center gap-1.5 text-[12px] font-semibold shrink-0"
                style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--accent-soft)" }}
              >
                <span>{moreThemesOpen ? "Less" : "More"}</span>
                <motion.span animate={{ rotate: moreThemesOpen ? 180 : 0 }} transition={spring}>
                  <ChevronDown size={14} />
                </motion.span>
              </Tap>
            )}
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {visibleAccents.map((a) => (
              <AccentSwatch key={a} accent={a} active={accent === a} unlocked={accentUnlocked(a, tier)}
                onPick={() => {
                  if (!accentUnlocked(a, tier)) { haptics.warning(); setPaywallContext("accents"); setPaywall(true); return; }
                  setAccent(a); haptics.success();
                }} />
            ))}
          </div>
        </div>
      </Section>

      <Section id="feedback" title={t("settings.feedback")}>
        <Group>
          <DockToggleRow
            icon={Volume2}
            color="#22c55e"
            label={t("settings.soundEffects")}
            sub={t("settings.soundEffectsSub")}
            active={soundEffectsEnabled}
            onClick={() => {
              const next = !soundEffectsEnabled;
              setSoundEffectsEnabled(next);
              haptics.selection();
              if (next) window.setTimeout(() => soundFeedback.selection(), 0);
            }}
          />
        </Group>
      </Section>

      {/* Maps */}
      <Section id="maps" title={t("maps.provider")}>
        <div className="glass rounded-3xl p-2 flex gap-2">
          {(["auto", "apple", "google"] as const).map((mp) => {
            const active = mapsProvider === mp;
            const label = mp === "auto" ? t("maps.auto") : mp === "apple" ? t("maps.apple") : t("maps.google");
            return (
              <Tap key={mp} haptic="selection" onClick={() => { setMapsProvider(mp); haptics.impact("light"); }}
                className="flex-1 relative py-2.5 rounded-2xl text-[13px] font-semibold">
                {active && <motion.div layoutId="maps-pill" className="absolute inset-0 rounded-2xl" style={{ background: "var(--grad)" }} transition={spring} />}
                <span className="relative z-10" style={{ color: active ? "#fff" : "var(--text-dim)" }}>{label}</span>
              </Tap>
            );
          })}
        </div>
      </Section>

      {/* Language */}
      <Section id="language" title={t("settings.language")}>
        <div className="glass rounded-3xl p-2 space-y-1">
          <Tap haptic="selection" onClick={() => { setLanguageAuto(!languageAuto); haptics.impact("light"); }}
            className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl" style={{ background: languageAuto ? "color-mix(in srgb, var(--accent) 16%, transparent)" : "transparent" }}>
            <Globe2 size={18} color={languageAuto ? "var(--accent-soft)" : "var(--text-dim)"} />
            <span className="flex-1 text-left">
              <span className="block text-[15px] font-semibold">{t("settings.languageAuto")}</span>
              <span className="block text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>{t("settings.languageAutoSub")}</span>
            </span>
            {languageAuto && (
              <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}
                className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "var(--grad)" }}>
                <Check size={14} color="#fff" strokeWidth={3} />
              </motion.div>
            )}
          </Tap>
          {LANGS.map((l, i) => (
            <div key={l}>
              <Tap haptic="selection" onClick={() => { setLanguage(l as Lang); haptics.impact("light"); }}
                className="w-full flex items-center gap-3 px-3 py-3 rounded-2xl">
                <span className="text-xl">{LANG_META[l].flag}</span>
                <span className="flex-1 text-left text-[15px] font-medium">{LANG_META[l].label}</span>
                {language === l && (
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}
                    className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "var(--grad)" }}>
                    <Check size={14} color="#fff" strokeWidth={3} />
                  </motion.div>
                )}
              </Tap>
              {i < LANGS.length - 1 && <div className="h-px mx-3" style={{ background: "var(--card-border)" }} />}
            </div>
          ))}
        </div>
      </Section>

      {/* About */}
      {SHOW_BILLING_DIAGNOSTICS && (
        <Section id="devBilling" title={t("settings.devBilling")}>
          <BillingDiagnosticsCard />
        </Section>
      )}

      <Section id="about" title={t("settings.about")}>
        <Group>
          <LinkRow icon={ThumbsUp} color="#f5a623" label={t("settings.rate")} onClick={() => { haptics.impact("light"); import("../lib/review").then((m) => m.requestReviewNow()).catch(() => {}); }} />
          <RowDivider />
          <LinkRow icon={LifeBuoy} color="#18e0c8" label={t("settings.support")} onClick={() => openUrl("https://getfasti.com/support")} />
          <RowDivider />
          <LinkRow icon={Shield} color="#34c759" label={t("settings.privacy")} onClick={() => openUrl("https://getfasti.com/privacy")} />
          <RowDivider />
          <LinkRow icon={FileText} color="#5b8cff" label={t("settings.terms")} onClick={() => openUrl("https://getfasti.com/terms")} />
          <RowDivider />
          <LinkRow icon={UserX} color="#ff6b6b" label={t("settings.deleteAccount")} onClick={() => { haptics.warning(); setDeleteMsg(""); setDeleteOpen(true); }} />
          <RowDivider />
          <div className="flex items-center gap-3 px-3.5 py-3.5">
            <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--text-dim) 18%, transparent)" }}>
              <Info size={15} color="var(--text-dim)" />
            </span>
            <span className="flex-1 text-[14px] font-medium">{t("settings.version")}</span>
            <span className="text-[13px] tabular-nums" style={{ color: "var(--text-dim)" }}>{APP_VERSION}</span>
          </div>
        </Group>
      </Section>

      {/* danger */}
      <div className="mt-2 mb-2">
        <Tap haptic="heavy" disabled={resetting} onClick={resetAllData}
          className="w-full text-center py-3.5 text-[13px] font-semibold rounded-2xl" style={{ color: "#ff6b6b", background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.16)", opacity: resetting ? 0.6 : 1 }}>
          {t("settings.resetData")}
        </Tap>
      </div>
      <p className="text-center text-[11px] mt-3 mb-2" style={{ color: "var(--text-dim)" }}>{t("settings.madeWith")}</p>

      <Paywall open={paywall} onClose={() => { setPaywall(false); setPaywallContext(undefined); }} source="settings" context={paywallContext} />
      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)} title={t("billing.cancelConfirmTitle")}>
        <div className="space-y-4 pb-2">
          <p className="text-[13px] leading-relaxed" style={{ color: "var(--text-dim)" }}>{t("billing.cancelConfirmBody")}</p>
          <label className="block">
            <div className="text-xs font-semibold mb-2 uppercase tracking-wide" style={{ color: "var(--text-dim)" }}>{t("billing.cancelReason")}</div>
            <textarea
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={t("billing.cancelReasonPh")}
              rows={3}
              className="w-full rounded-2xl p-3 text-[14px] outline-none resize-none"
              style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
            />
          </label>
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => setCancelOpen(false)} className="flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass">
              {t("billing.keepPlan")}
            </Tap>
            <div className="flex-1">
              <PrimaryButton onClick={confirmCancel}>
                {t("billing.confirmCancel")}
              </PrimaryButton>
            </div>
          </div>
        </div>
      </Sheet>

      <Sheet open={deleteOpen} onClose={() => { if (!deleting) setDeleteOpen(false); }} title={t("settings.deleteData.title")}>
        <div className="space-y-4 pb-2">
          <div className="rounded-2xl p-3.5 flex items-start gap-3" style={{ background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.3)" }}>
            <AlertTriangle size={18} color="#ff6b6b" className="shrink-0 mt-0.5" />
            <p className="text-[13px] leading-relaxed" style={{ color: "var(--text)" }}>
              {signedIn ? t("settings.deleteData.bodyAccount") : t("settings.deleteData.bodyLocal")}
            </p>
          </div>
          <ul className="space-y-1.5 text-[12.5px]" style={{ color: "var(--text-dim)" }}>
            {(signedIn ? ["settings.deleteData.itemAccount", "settings.deleteData.itemCloud", "settings.deleteData.itemDevice"] : ["settings.deleteData.itemDevice"]).map((k) => (
              <li key={k} className="flex items-start gap-2"><Trash2 size={13} className="shrink-0 mt-0.5" color="#ff6b6b" />{t(k)}</li>
            ))}
          </ul>
          {deleteMsg && <p className="text-[12px] text-center" style={{ color: "#ff9b9b" }}>{deleteMsg}</p>}
          <div className="flex gap-3">
            <Tap haptic="light" onClick={() => { if (!deleting) setDeleteOpen(false); }} className="flex-1 py-3.5 rounded-2xl text-[14px] font-semibold text-center glass" style={{ opacity: deleting ? 0.6 : 1 }}>
              {t("common.cancel")}
            </Tap>
            <Tap haptic="heavy" disabled={deleting} onClick={deleteEverything}
              className="flex-1 py-3.5 rounded-2xl text-[14px] font-bold text-center flex items-center justify-center gap-2" style={{ background: "#ff6b6b", color: "#fff", opacity: deleting ? 0.6 : 1 }}>
              <Trash2 size={15} /> {deleting ? t("sync.syncing") : t("settings.deleteData.confirm")}
            </Tap>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

function BillingDiagnosticsCard() {
  const [info, setInfo] = useState<BillingDiagnostics | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = async () => {
    setLoading(true);
    try {
      setInfo(await getBillingDiagnostics());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  const rows = info ? [
    ["Mode", info.mode],
    ["Platform", info.platform],
    ["Key", info.keyStatus],
    ["RC enabled", info.rcEnabled ? "yes" : "no"],
    ["Storefront", info.storefront || "unknown"],
    ["App user", info.appUserID || "anonymous / none"],
    ["Anonymous", info.isAnonymous == null ? "unknown" : info.isAnonymous ? "yes" : "no"],
    ["Entitlement", info.entitlement?.tier || "none"],
    ["Offerings", info.offerings.length ? info.offerings.join(", ") : "none"],
    ["Products", info.products.length ? `${info.products.length} found` : "none"],
    ["Direct store products", info.directProducts.length ? `${info.directProducts.length} found` : "none"],
  ] as const : [];

  return (
    <div className="glass rounded-3xl p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[14px] font-semibold">RevenueCat diagnostics</div>
          <div className="text-[12px] mt-0.5" style={{ color: "var(--text-dim)" }}>
            Quick iOS sanity check for keys, offerings, and linked account state.
          </div>
        </div>
        <Tap
          haptic="selection"
          onClick={() => { refresh().catch(() => {}); }}
          className="px-3 py-2 rounded-xl text-[12px] font-semibold"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", opacity: loading ? 0.65 : 1 }}
        >
          {loading ? "Checking…" : "Refresh"}
        </Tap>
      </div>

      {info && (
        <>
          <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[12.5px]">
            {rows.map(([label, value]) => (
              <div key={label} className="contents">
                <div style={{ color: "var(--text-dim)" }}>{label}</div>
                <div className="break-words">{value}</div>
              </div>
            ))}
          </div>

          {!!info.error && (
            <div className="rounded-2xl p-3 text-[12px]" style={{ background: "rgba(255,80,80,0.08)", border: "1px solid rgba(255,80,80,0.25)", color: "#ff9b9b" }}>
              {info.error}
            </div>
          )}

          {!!info.products.length && (
            <div className="rounded-2xl p-3 text-[12px] leading-relaxed break-words" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
              {info.products.join(" | ")}
            </div>
          )}

          {!!info.directProducts.length && (
            <div className="rounded-2xl p-3 text-[12px] leading-relaxed break-words" style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text-dim)" }}>
              {info.directProducts.join(" | ")}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function NumberField({
  label,
  value,
  prefix = "",
  suffix = "",
  step,
  onChange,
}: {
  label: string;
  value: number;
  prefix?: string;
  suffix?: string;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-2 min-w-0">
      <span className="min-w-0 text-[13px] font-medium leading-snug">{label}</span>
      <div className="relative w-full">
        {prefix && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[12px]" style={{ color: "var(--text-dim)" }}>{prefix}</span>}
        <input
          type="number"
          min="0"
          step={step}
          value={value}
          onChange={(e) => onChange(Math.max(0, Number(e.target.value)))}
          className={`w-full rounded-xl py-2.5 text-[13px] font-semibold tabular-nums outline-none ${prefix ? "pl-7" : "pl-3"} ${suffix ? "pr-8" : "pr-3"}`}
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        />
        {suffix && <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[12px]" style={{ color: "var(--text-dim)" }}>{suffix}</span>}
      </div>
    </label>
  );
}

function ProfileField({
  icon: Icon,
  color,
  label,
  value,
  type = "text",
  placeholder,
  maxLength,
  onChange,
}: {
  icon: LucideIcon;
  color: string;
  label: string;
  value: string;
  type?: "text" | "date";
  placeholder?: string;
  maxLength?: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex items-center gap-3 min-w-0">
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>
        <Icon size={16} color={color} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium mb-1.5">{label}</span>
        <input
          type={type}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-xl px-3 py-2.5 text-[13px] font-semibold outline-none"
          style={{ background: "var(--fill)", border: "1px solid var(--card-border)", color: "var(--text)" }}
        />
      </span>
    </label>
  );
}

function ProfileRegionField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useT();
  const language = useStore((s) => s.language);
  const [detecting, setDetecting] = useState(false);
  const detect = async () => {
    if (detecting) return;
    setDetecting(true);
    try {
      const result = await detectRegionFromLocation({ requestPermission: true });
      if (result.region) onChange(result.region);
      result.region ? haptics.success() : haptics.warning();
    } finally {
      setDetecting(false);
    }
  };
  return (
    <div className="flex items-start gap-3 min-w-0">
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-5" style={{ background: "color-mix(in srgb, #38bdf8 22%, transparent)" }}>
        <Globe2 size={16} color="#38bdf8" />
      </span>
      <div className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium mb-1.5">{t("settings.region")}</span>
        <div className="min-h-[44px] rounded-xl px-3 flex items-center gap-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <span className="flex-1 min-w-0 text-[13px] font-semibold truncate">{regionLabel(value, language)}</span>
          <Tap haptic="selection" disabled={detecting} onClick={() => void detect()} className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center disabled:opacity-50" style={{ background: "var(--card)" }} ariaLabel={t("settings.detectRegion")}>
            <RefreshCw size={14} className={detecting ? "animate-spin" : ""} />
          </Tap>
        </div>
      </div>
    </div>
  );
}

/** Section title doubles as a minimize toggle so a crowded Settings screen can
 *  breathe — collapse state is per-section and persists across sessions. */
function Section({ id, title, children, tourAnchor }: { id: string; title: string; children: React.ReactNode; tourAnchor?: string }) {
  const collapsed = useStore((s) => s.collapsedSettingsSections.includes(id));
  const toggleSettingsSection = useStore((s) => s.toggleSettingsSection);
  const activeTourAnchor = useTour((s) => s.steps[s.stepIndex]?.anchor);
  const tourTargetsSection = settingsSectionForTourAnchor(activeTourAnchor) === id;
  const expanded = tourTargetsSection || !collapsed;
  return (
    <div id={`settings-section-${id}`} className="mb-6">
      <Tap
        data-tour={tourAnchor}
        haptic="selection"
        onClick={() => toggleSettingsSection(id)}
        ariaLabel={expanded ? `${title} — collapse` : `${title} — expand`}
        ariaExpanded={expanded}
        ariaControls={`settings-section-content-${id}`}
        className="w-full flex items-center justify-between gap-2 mb-2.5 px-1"
      >
        <span className="text-[12px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>{title}</span>
        <motion.span animate={{ rotate: expanded ? 0 : -90 }} transition={spring} style={{ color: "var(--text-dim)" }}>
          <ChevronDown size={14} />
        </motion.span>
      </Tap>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            id={`settings-section-content-${id}`}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            {children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Inset-grouped list container (iOS-style). */
function Group({ children }: { children: React.ReactNode }) {
  return <div className="glass rounded-3xl overflow-hidden">{children}</div>;
}

function RowDivider() {
  return <div className="h-px ml-12" style={{ background: "var(--card-border)" }} />;
}

/** A tappable settings row with a leading colored icon chip and a chevron. */
function LinkRow({ icon: Icon, color, label, onClick }: { icon: LucideIcon; color: string; label: string; onClick: () => void }) {
  return (
    <Tap haptic="light" onClick={onClick} className="w-full flex items-center gap-3 px-3.5 py-3.5 text-left">
      <span className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>
        <Icon size={15} color={color} />
      </span>
      <span className="flex-1 text-[14px] font-medium">{label}</span>
      <ChevronRight size={16} color="var(--text-dim)" />
    </Tap>
  );
}

function DockToggleRow({
  icon: Icon,
  color,
  label,
  sub,
  active,
  onClick,
}: {
  icon: LucideIcon;
  color: string;
  label: string;
  sub: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Tap
      haptic="selection"
      onClick={onClick}
      role="switch"
      ariaLabel={label}
      aria-checked={active}
      className="w-full flex items-center gap-3 px-3.5 py-3.5 text-left"
    >
      <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ background: `color-mix(in srgb, ${color} 22%, transparent)` }}>
        <Icon size={16} color={color} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold">{label}</span>
        <span className="block text-[11.5px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{sub}</span>
      </span>
      <span
        className="w-11 h-6 rounded-full p-0.5 shrink-0 transition-colors"
        style={{ background: active ? "var(--grad)" : "var(--fill-2)", border: "1px solid var(--card-border)" }}
      >
        <motion.span
          className="block w-5 h-5 rounded-full"
          style={{ background: "#fff" }}
          animate={{ x: active ? 19 : 0 }}
          transition={spring}
        />
      </span>
    </Tap>
  );
}

function openUrl(url: string) {
  try {
    const w = window.open(url, "_blank");
    if (!w) window.location.href = url;
  } catch {
    window.location.href = url;
  }
}

function Meter({ label, used, limit, fmtLimit }: { label: string; used: number; limit: number; fmtLimit: (n: number) => string }) {
  const pct = limit < 0 ? 0.12 : Math.min(1, used / Math.max(1, limit));
  const full = limit >= 0 && used >= limit;
  return (
    <div>
      <div className="flex justify-between items-baseline mb-1.5">
        <span className="text-[13px]">{label}</span>
        <span className="text-[12px] tabular-nums" style={{ color: full ? "#ff6b6b" : "var(--text-dim)" }}>
          {used} / {fmtLimit(limit)}
        </span>
      </div>
      <div className="h-1.5 rounded-full overflow-hidden" style={{ background: "var(--fill-2)" }}>
        <motion.div className="h-full rounded-full" style={{ background: full ? "#ff6b6b" : "var(--grad)" }}
          initial={{ width: 0 }} animate={{ width: `${(limit < 0 ? 0.12 : pct) * 100}%` }} transition={spring} />
      </div>
    </div>
  );
}

function AccentSwatch({ accent, active, unlocked, onPick }: { accent: Accent; active: boolean; unlocked: boolean; onPick: () => void }) {
  const meta = ACCENT_META[accent];
  return (
    <Tap haptic="none" onClick={onPick} className="flex flex-col items-center gap-1.5">
      <div className="relative w-full rounded-2xl flex items-center justify-center" style={{ height: 52, background: `linear-gradient(135deg, ${meta.colors[0]}, ${meta.colors[1]})`, opacity: unlocked ? 1 : 0.4 }}>
        {active && (
          <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}
            className="w-6 h-6 rounded-full flex items-center justify-center" style={{ background: "rgba(0,0,0,0.35)" }}>
            <Check size={14} color="#fff" strokeWidth={3} />
          </motion.div>
        )}
        {!unlocked && (
          <div className="absolute inset-0 flex items-center justify-center rounded-2xl" style={{ background: "rgba(0,0,0,0.35)" }}>
            <Lock size={16} color="#fff" />
          </div>
        )}
      </div>
      <span className="text-[11px]" style={{ color: active ? "var(--accent-soft)" : "var(--text-dim)" }}>{meta.label}</span>
    </Tap>
  );
}
