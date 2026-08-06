import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { AtSign, Check, Copy, Eye, ImagePlus, Mail, Share2, Trash2, Trophy, UserRound } from "lucide-react";
import { PrimaryButton, Spinner, Tap } from "./ui";
import { bootstrapSocialProfile, saveSocialProfile, socialHandleErrorMessage } from "../lib/peopleHub";
import { socialProfileInviteUrl } from "../lib/socialProfileInvite";
import { haptics } from "../lib/haptics";
import { copyTextToClipboard } from "../lib/clipboard";
import { useT } from "../lib/useT";
import { useStore } from "../lib/store";
import type { SocialProfile } from "../lib/types";
import { fetchLeaderboardProfile, saveLeaderboardProfile, type LeaderboardProfilePreferences } from "../lib/leaderboard";
import XpLevelSummary from "./XpLevelSummary";

const HANDLE_RE = /^[a-z0-9_]{3,20}$/;

function normalizeHandleInput(value: string): string {
  return value.trim().replace(/^@/, "").toLowerCase();
}

/** Apple Sign In deliberately never hands back a photo (privacy design), so this
 *  is effectively Google-only in practice — but stays provider-agnostic so any
 *  future provider that does supply photoURL picks it up for free. */
function signInPhotoSource(user: User | null): { url: string; label: string } | null {
  if (!user?.photoURL) return null;
  const provider = user.providerData.find((p) => p.photoURL)?.providerId || "";
  const label = provider === "google.com" ? "Google" : provider === "apple.com" ? "Apple" : "sign-in";
  return { url: user.photoURL, label };
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return ((parts[0][0] || "") + (parts.length > 1 ? parts[parts.length - 1][0] || "" : "")).toUpperCase();
}

type ShareLine = { label: string; value: string; copyValue: string };

function shareLines(profile: SocialProfile, email: string, t: (key: string, vars?: Record<string, string | number>) => string): ShareLine[] {
  const lines: ShareLine[] = [
    {
      label: t("people.profile.shareName"),
      value: profile.displayName || t("people.profile.shareNameFallback"),
      copyValue: profile.displayName || "",
    },
  ];
  if (profile.handle && profile.discoverableByHandle !== false) {
    lines.push({
      label: t("people.profile.shareUsername"),
      value: `@${profile.handle}`,
      copyValue: `@${profile.handle}`,
    });
  }
  if (profile.discoverableByEmail === true && email) {
    lines.push({
      label: t("people.profile.shareEmail"),
      value: email,
      copyValue: email,
    });
  }
  return lines;
}

function buildShareText(profile: SocialProfile, email: string, inviteUrl: string, t: (key: string, vars?: Record<string, string | number>) => string): string {
  const details = shareLines(profile, email, t)
    .map((line) => `${line.label}: ${line.copyValue}`)
    .join("\n");
  return t("people.profile.shareText", {
    name: profile.displayName || t("people.profile.shareNameFallback"),
    details,
    link: inviteUrl,
  });
}

export default function SocialProfileSettings({ user }: { user: User | null }) {
  const t = useT();
  const onboardingName = useStore((s) => s.userProfile.name);
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [photoRef, setPhotoRef] = useState("");
  const [discoverableByEmail, setDiscoverableByEmail] = useState(false);
  const [discoverableByHandle, setDiscoverableByHandle] = useState(true);
  const [copied, setCopied] = useState(false);
  const [shareToast, setShareToast] = useState("");
  const [leaderboardPrefs, setLeaderboardPrefs] = useState<LeaderboardProfilePreferences | null>(null);
  const [leaderboardSaving, setLeaderboardSaving] = useState(false);

  const signedInEmail = user?.email?.trim().toLowerCase() || "";
  const canUseEmailDiscovery = !!signedInEmail;

  useEffect(() => {
    if (!user?.uid) {
      setProfile(null);
      return;
    }
    let alive = true;
    setLoading(true);
    void bootstrapSocialProfile(onboardingName)
      .then((next) => {
        if (!alive) return;
        setProfile(next);
        setDisplayName(next.displayName || "");
        setHandle(next.handle || "");
        setPhotoRef(next.photoRef || "");
        setDiscoverableByEmail(next.discoverableByEmail === true);
        setDiscoverableByHandle(next.discoverableByHandle !== false);
      })
      .catch(() => {
        if (!alive) return;
        setMessage(t("people.profile.loadFailed"));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => { alive = false; };
  }, [user?.uid, onboardingName, t]);

  useEffect(() => {
    if (!user?.uid) { setLeaderboardPrefs(null); return; }
    let alive = true;
    void fetchLeaderboardProfile().then((prefs) => { if (alive) setLeaderboardPrefs(prefs); }).catch(() => {});
    return () => { alive = false; };
  }, [user?.uid]);

  const updateLeaderboardPreference = async (patch: Partial<LeaderboardProfilePreferences>) => {
    if (!leaderboardPrefs || leaderboardSaving) return;
    const previous = leaderboardPrefs;
    const optimistic = { ...previous, ...patch };
    setLeaderboardPrefs(optimistic);
    setLeaderboardSaving(true);
    try {
      setLeaderboardPrefs(await saveLeaderboardProfile(patch));
      haptics.success();
    } catch {
      setLeaderboardPrefs(previous);
      setMessage("Could not update leaderboard privacy. Try again.");
      haptics.error();
    } finally {
      setLeaderboardSaving(false);
    }
  };

  const handleValid = useMemo(() => !handle || HANDLE_RE.test(normalizeHandleInput(handle)), [handle]);
  const dirty = useMemo(() => {
    if (!profile) return !!displayName.trim() || !!handle.trim() || !!photoRef.trim() || discoverableByEmail;
    return displayName.trim() !== (profile.displayName || "")
      || normalizeHandleInput(handle) !== (profile.handle || "")
      || photoRef.trim() !== (profile.photoRef || "")
      || discoverableByEmail !== (profile.discoverableByEmail === true)
      || discoverableByHandle !== (profile.discoverableByHandle !== false);
  }, [profile, displayName, handle, photoRef, discoverableByEmail, discoverableByHandle]);
  const signInPhoto = useMemo(() => signInPhotoSource(user), [user]);

  const shareProfile = profile;
  const inviteUrl = useMemo(() => (shareProfile ? socialProfileInviteUrl(shareProfile) : ""), [shareProfile]);
  const shareText = useMemo(
    () => (shareProfile && inviteUrl ? buildShareText(shareProfile, signedInEmail, inviteUrl, t) : ""),
    [shareProfile, signedInEmail, inviteUrl, t],
  );
  const visibleShareLines = useMemo(
    () => (shareProfile ? shareLines(shareProfile, signedInEmail, t) : []),
    [shareProfile, signedInEmail, t],
  );
  const hasFriendlyDiscovery = !!shareProfile && (
    (!!shareProfile.handle && shareProfile.discoverableByHandle !== false)
    || (shareProfile.discoverableByEmail === true && !!signedInEmail)
  );

  const copyShareInfo = async () => {
    if (!shareText) return;
    try {
      await copyTextToClipboard(shareText);
      setCopied(true);
      setShareToast(t("people.profile.copied"));
      haptics.success();
      setTimeout(() => {
        setCopied(false);
        setShareToast("");
      }, 1800);
    } catch {
      setShareToast(t("people.profile.shareFailed"));
      haptics.error();
    }
  };

  const shareProfileInfo = async () => {
    if (!shareText) return;
    const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
    try {
      if (nav.share) {
        await nav.share({
          title: t("people.profile.shareTitle"),
          text: shareText,
          url: inviteUrl || "https://getfasti.com",
        });
        return;
      }
    } catch (err) {
      if ((err as DOMException)?.name === "AbortError") return;
    }
    await copyShareInfo();
  };

  const save = async () => {
    if (!user?.uid || saving) return;
    const cleanHandle = normalizeHandleInput(handle);
    if (cleanHandle && !HANDLE_RE.test(cleanHandle)) {
      setMessage(t("people.profile.handleInvalid"));
      haptics.error();
      return;
    }
    setSaving(true);
    setMessage("");
    try {
      const next = await saveSocialProfile({
        displayName: displayName.trim() || undefined,
        handle: cleanHandle || null,
        photoRef: photoRef.trim() || null,
        discoverableByEmail: canUseEmailDiscovery ? discoverableByEmail : false,
        discoverableByHandle: cleanHandle ? discoverableByHandle : false,
      });
      setProfile(next);
      setDisplayName(next.displayName || "");
      setHandle(next.handle || "");
      setPhotoRef(next.photoRef || "");
      setDiscoverableByEmail(next.discoverableByEmail === true);
      setDiscoverableByHandle(next.discoverableByHandle !== false);
      setMessage(t("people.profile.saved"));
      haptics.success();
    } catch (err) {
      setMessage(socialHandleErrorMessage(err, t));
      haptics.error();
    } finally {
      setSaving(false);
    }
  };

  if (!user?.uid) return null;

  return (
    <div className="rounded-[18px] p-4 space-y-4" style={{ background: "var(--bg-soft)", border: "1px solid var(--card-border)" }}>
      <div>
        <div className="text-[14px] font-semibold">{t("people.profile.title")}</div>
        <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("people.profile.sub")}</div>
      </div>

      {loading ? (
        <div className="py-6 flex justify-center"><Spinner size={20} /></div>
      ) : (
        <>
          <div className="flex items-center gap-3">
            <div
              className="w-16 h-16 rounded-full shrink-0 flex items-center justify-center overflow-hidden text-[20px] font-semibold"
              style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)", color: "var(--accent-soft)" }}
            >
              {photoRef ? (
                <img
                  src={photoRef}
                  alt=""
                  className="w-full h-full object-cover"
                  onError={() => setPhotoRef("")}
                />
              ) : (
                initials(displayName || profile?.displayName || "")
              )}
            </div>
            <div className="min-w-0 flex-1 flex flex-wrap gap-2">
              {signInPhoto && signInPhoto.url !== photoRef && (
                <Tap
                  haptic="light"
                  onClick={() => setPhotoRef(signInPhoto.url)}
                  ariaLabel={t("people.profile.useSignInPhoto", { provider: signInPhoto.label })}
                  className="px-3 py-2 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5"
                  style={{ background: "transparent", border: "1px solid var(--card-border)" }}
                >
                  <ImagePlus size={14} color="var(--accent-soft)" />
                  {t("people.profile.useSignInPhoto", { provider: signInPhoto.label })}
                </Tap>
              )}
              {photoRef && (
                <Tap
                  haptic="light"
                  onClick={() => setPhotoRef("")}
                  ariaLabel={t("people.profile.removePhoto")}
                  className="px-3 py-2 rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5"
                  style={{ background: "transparent", border: "1px solid var(--card-border)", color: "#ff8f9b" }}
                >
                  <Trash2 size={14} />
                  {t("people.profile.removePhoto")}
                </Tap>
              )}
            </div>
          </div>

          {shareProfile && (
            <div className="rounded-[16px] p-3 space-y-3" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
              <div>
                <div className="text-[14px] font-semibold">{t("people.profile.shareTitle")}</div>
                <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{t("people.profile.shareSub")}</div>
              </div>

              <div className="rounded-[14px] overflow-hidden [&>*+*]:border-t [&>*+*]:border-[color:var(--card-border)]" style={{ background: "var(--fill)" }}>
                {inviteUrl && (
                  <div className="px-3.5 py-3">
                    <div className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{t("people.profile.shareLink")}</div>
                    <div className="text-[13px] font-medium mt-0.5 break-all" style={{ color: "var(--accent)" }}>{inviteUrl}</div>
                  </div>
                )}
                {visibleShareLines.map((line) => (
                  <div key={line.label} className="px-3.5 py-3">
                    <div className="text-[10.5px] uppercase tracking-[0.14em] font-semibold" style={{ color: "var(--text-dim)" }}>{line.label}</div>
                    <div className={`text-[14px] font-medium mt-0.5 break-all ${line.label === t("people.profile.shareUid") ? "font-mono text-[13px]" : ""}`}>{line.value}</div>
                  </div>
                ))}
              </div>

              {!hasFriendlyDiscovery && (
                <div className="text-[12px] px-1 leading-snug" style={{ color: "var(--text-dim)" }}>{t("people.profile.shareEmpty")}</div>
              )}

              {dirty && (
                <div className="text-[12px] px-1 leading-snug" style={{ color: "#ffb454" }}>{t("people.profile.shareStale")}</div>
              )}

              <div className="flex items-center gap-2">
                <Tap
                  haptic="light"
                  onClick={() => void copyShareInfo()}
                  ariaLabel={t("people.profile.copyButton")}
                  className="flex-1 h-11 rounded-[14px] flex items-center justify-center gap-2 font-semibold text-[13px]"
                  style={{ background: "transparent", border: "1px solid var(--card-border)" }}
                >
                  {copied ? <Check size={16} color="#4ade80" /> : <Copy size={16} color="var(--text)" />}
                  {t("people.profile.copyButton")}
                </Tap>
                <Tap
                  haptic="medium"
                  onClick={() => void shareProfileInfo()}
                  ariaLabel={t("people.profile.shareButton")}
                  className="flex-1 h-11 rounded-[14px] flex items-center justify-center gap-2 font-semibold text-[13px]"
                  style={{ background: "var(--accent)", color: "#fff" }}
                >
                  <Share2 size={16} />
                  {t("people.profile.shareButton")}
                </Tap>
              </div>

              {shareToast && (
                <div className="text-[12px] font-semibold px-1" style={{ color: shareToast === t("people.profile.copied") ? "var(--accent-soft)" : "#ff8f9b" }}>
                  {shareToast}
                </div>
              )}
            </div>
          )}

          <Field
            icon={UserRound}
            label={t("people.profile.displayName")}
            value={displayName}
            onChange={setDisplayName}
            placeholder={t("people.profile.displayNamePlaceholder")}
          />
          <Field
            icon={AtSign}
            label={t("people.profile.username")}
            value={handle}
            onChange={(value) => setHandle(normalizeHandleInput(value))}
            placeholder={t("people.profile.usernamePlaceholder")}
            prefix="@"
            hint={!handleValid ? t("people.profile.handleInvalid") : t("people.profile.usernameHint")}
            invalid={!handleValid}
          />

          <ToggleRow
            icon={AtSign}
            label={t("people.profile.findByUsername")}
            sub={handle ? t("people.profile.findByUsernameSubOn", { handle }) : t("people.profile.findByUsernameSubOff")}
            active={!!handle && discoverableByHandle}
            disabled={!handle}
            onClick={() => {
              if (!handle) return;
              setDiscoverableByHandle((value) => !value);
              haptics.selection();
            }}
          />

          <ToggleRow
            icon={Mail}
            label={t("people.profile.findByEmail")}
            sub={canUseEmailDiscovery
              ? t("people.profile.findByEmailSub", { email: signedInEmail })
              : t("people.profile.findByEmailSubNoEmail")}
            active={canUseEmailDiscovery && discoverableByEmail}
            disabled={!canUseEmailDiscovery}
            onClick={() => {
              if (!canUseEmailDiscovery) return;
              setDiscoverableByEmail((value) => !value);
              haptics.selection();
            }}
          />

          {user?.uid && <XpLevelSummary className="mt-2" />}

          {leaderboardPrefs && (
            <div className="space-y-2 pt-2" style={{ borderTop: "1px solid var(--card-border)" }} data-tour="tour-leaderboard-privacy">
              <div className="text-[12px] font-semibold px-1">Leaderboard privacy</div>
              <ToggleRow
                icon={Eye}
                label="Show my academic detail on the leaderboard"
                sub="Off by default. When on, average grade, GPA, top category, and your full earned-badge list are visible from your leaderboard profile."
                active={leaderboardPrefs.revealAcademicDetail}
                disabled={leaderboardSaving}
                onClick={() => void updateLeaderboardPreference({ revealAcademicDetail: !leaderboardPrefs.revealAcademicDetail })}
              />
              <ToggleRow
                icon={Trophy}
                label="Leave the leaderboard"
                sub="When on, your row and all of its detail are excluded server-side from every course-category leaderboard."
                active={leaderboardPrefs.optedOutOfLeaderboard}
                disabled={leaderboardSaving}
                onClick={() => void updateLeaderboardPreference({ optedOutOfLeaderboard: !leaderboardPrefs.optedOutOfLeaderboard })}
              />
            </div>
          )}

          {message && (
            <div className="text-[12px] font-semibold px-1" style={{ color: message === t("people.profile.saved") ? "var(--accent-soft)" : "#ff8f9b" }}>
              {message}
            </div>
          )}

          <PrimaryButton loading={saving} disabled={!dirty || !handleValid} onClick={() => void save()}>
            {t("people.profile.save")}
          </PrimaryButton>
        </>
      )}
    </div>
  );
}

function Field({
  icon: Icon,
  label,
  value,
  onChange,
  placeholder,
  prefix,
  hint,
  invalid,
}: {
  icon: typeof UserRound;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  prefix?: string;
  hint?: string;
  invalid?: boolean;
}) {
  return (
    <label className="block space-y-1.5">
      <div className="text-[12px] font-semibold px-1">{label}</div>
      <div className="relative">
        {prefix && (
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[14px] font-semibold" style={{ color: "var(--text-dim)" }}>
            {prefix}
          </span>
        )}
        <Icon size={16} className="absolute right-3 top-1/2 -translate-y-1/2" color="var(--text-dim)" />
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="w-full h-12 rounded-[13px] pr-10 text-[14px] font-medium outline-none"
          style={{
            background: "var(--fill)",
            border: `1px solid ${invalid ? "rgba(255,120,120,0.55)" : "transparent"}`,
            color: "var(--text)",
            paddingLeft: prefix ? "2rem" : "0.875rem",
          }}
        />
      </div>
      {hint && <div className="text-[11px] px-1 leading-snug" style={{ color: invalid ? "#ff8f9b" : "var(--text-dim)" }}>{hint}</div>}
    </label>
  );
}

function ToggleRow({
  icon: Icon,
  label,
  sub,
  active,
  disabled,
  onClick,
}: {
  icon: typeof Mail;
  label: string;
  sub: string;
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tap
      onClick={onClick}
      disabled={disabled}
      className="w-full rounded-[14px] p-3 flex items-center gap-3 text-left"
      style={{ background: "var(--fill)", opacity: disabled ? 0.55 : 1 }}
    >
      <div className="w-10 h-10 rounded-[12px] flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 11%, transparent)" }}>
        <Icon size={18} color="var(--accent-soft)" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-semibold">{label}</div>
        <div className="text-[12px] mt-0.5 leading-snug" style={{ color: "var(--text-dim)" }}>{sub}</div>
      </div>
      <div className="w-11 h-7 rounded-full p-0.5 shrink-0" style={{ background: active ? "var(--accent)" : "var(--fill-2)", border: "1px solid var(--card-border)" }}>
        <div className="w-6 h-6 rounded-full bg-white transition-transform" style={{ transform: active ? "translateX(16px)" : "translateX(0)" }} />
      </div>
    </Tap>
  );
}
