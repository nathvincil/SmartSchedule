import { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import { AlertTriangle, Check, FlaskConical, GraduationCap, GitMerge, Link2, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { watchCloudUser } from "../lib/cloudSync";
import { friendlyApiError } from "../lib/apiErrors";
import { useStore } from "../lib/store";
import {
  LMS_PROVIDERS,
  LMS_INSTITUTION_TARGETS,
  buildLmsDemoSyncPayload,
  createLmsConnection,
  disconnectLmsConnection,
  buildLmsMergePlan,
  fetchLmsConnections,
  lmsProviderDefinition,
  normalizeLmsBaseUrl,
  normalizeLmsSyncPayload,
  syncLmsConnection,
} from "../lib/lms";
import type { LmsConnection, LmsProvider } from "../lib/types";
import type { LmsMergePlan } from "../lib/lms";
import { PrimaryButton, Tap } from "./ui";
import { useT } from "../lib/useT";

function providerTitle(provider: LmsProvider): string {
  return lmsProviderDefinition(provider).name;
}

export default function LmsConnectionsSettings() {
  const t = useT();
  const storedConnections = useStore((state) => state.lmsConnections);
  const localCourses = useStore((state) => state.courses);
  const setLmsConnections = useStore((state) => state.setLmsConnections);
  const importLmsCourse = useStore((state) => state.importLmsCourse);
  const [user, setUser] = useState<User | null>(null);
  const [connections, setConnections] = useState<LmsConnection[]>(storedConnections);
  const [provider, setProvider] = useState<LmsProvider>("canvas");
  const [institutionId, setInstitutionId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [pendingReview, setPendingReview] = useState<{ connection: LmsConnection; plans: LmsMergePlan[] } | null>(null);
  const [localPreviewCourses, setLocalPreviewCourses] = useState<LmsMergePlan[]>([]);
  const [demoRole, setDemoRole] = useState<"student" | "instructor" | "admin">("student");
  const localPreviewEnabled = import.meta.env.DEV && import.meta.env.VITE_ENABLE_LMS_LOCAL_PREVIEW === "true";

  const definition = useMemo(() => lmsProviderDefinition(provider), [provider]);

  useEffect(() => watchCloudUser(setUser), []);
  useEffect(() => setConnections(storedConnections), [storedConnections]);
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    fetchLmsConnections().then((remote) => {
      if (!cancelled) {
        setConnections(remote);
        setLmsConnections(remote);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [setLmsConnections, user]);
  useEffect(() => {
    if (institutionId) return;
    setBaseUrl(definition.defaultBaseUrl || "");
    setLabel("");
  }, [definition, institutionId]);

  // The connector UI stays intentionally unavailable until the institution and
  // provider authorization work is ready for production. Keep the existing
  // implementation below intact so it can be re-enabled without redesigning it.
  const schoolIntegrationsComingSoon = !localPreviewEnabled;

  if (schoolIntegrationsComingSoon) {
    return (
      <div className="glass rounded-3xl p-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <GraduationCap size={19} color="var(--accent-soft)" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <div className="text-[14px] font-semibold">{t("ui.lmsConnect")}</div>
              <span className="rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide" style={{ background: "color-mix(in srgb, var(--accent) 14%, var(--fill))", color: "var(--accent-soft)" }}>
                {t("ui.comingSoon")}
              </span>
            </div>
            <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
              {t("ui.lmsSoonBody")}
            </div>
          </div>
        </div>
      </div>
    );
  }

  const chooseInstitution = (id: string) => {
    setInstitutionId(id);
    const target = LMS_INSTITUTION_TARGETS.find((item) => item.id === id);
    if (!target) {
      setProvider("canvas");
      setBaseUrl("");
      setLabel("");
      return;
    }
    setProvider(target.provider);
    setBaseUrl(target.baseUrl || "");
    setLabel(target.name);
  };

  const run = async (key: string, work: () => Promise<void>, success: string) => {
    if (busy) return;
    setBusy(key);
    setError("");
    setMessage("");
    try {
      await work();
      setMessage(success);
    } catch (err) {
      setError(friendlyApiError(err, t));
    } finally {
      setBusy(null);
    }
  };

  const connect = () => void run("connect", async () => {
    const normalized = normalizeLmsBaseUrl(baseUrl);
    if (!normalized) throw new Error("Enter a valid school platform URL.");
    const result = await createLmsConnection({ provider, baseUrl: normalized, label: label.trim() || undefined });
    if (!result.connection) throw new Error("The school platform connection could not be saved.");
    const next = [...connections.filter((item) => item.id !== result.connection!.id), result.connection];
    setConnections(next);
    setLmsConnections(next);
    setMessage(`${providerTitle(provider)} is saved. ${definition.setupNote}`);
  }, "Connection saved.");

  const sync = (connection: LmsConnection) => void run(`sync:${connection.id}`, async () => {
    const result = await syncLmsConnection(connection.id);
    if (!result.ok) throw new Error(result.message || "School platform sync is not ready.");
    const normalized = normalizeLmsSyncPayload(result, connection);
    if (!normalized.courses.length) {
      setPendingReview(null);
      setMessage("The connection is ready, but no courses were returned.");
      return;
    }
    setPendingReview({ connection, plans: buildLmsMergePlan(normalized.courses, localCourses, connection) });
  }, "Sync complete.");

  const previewDemo = (connection: LmsConnection) => {
    const normalized = normalizeLmsSyncPayload(buildLmsDemoSyncPayload(), connection);
    setError("");
    setMessage("Local preview loaded. Nothing was sent to Canvas, Brightspace, Moodle, or StudiUM.");
    setPendingReview({ connection, plans: buildLmsMergePlan(normalized.courses, localCourses, connection) });
  };

  const loadLocalBrightspacePreview = () => {
    const connection: LmsConnection = {
      id: "brightspace-local-demo",
      provider: "brightspace",
      baseUrl: "https://fasti.d2l-partners.brightspace.com",
      label: "Fasti D2L Sandbox · local preview",
      status: "needs_setup",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      importedCourseIds: [],
    };
    const normalized = normalizeLmsSyncPayload(buildLmsDemoSyncPayload(), connection);
    const plans = buildLmsMergePlan(normalized.courses, localCourses, connection);
    setLocalPreviewCourses(plans);
    setMessage("Sample data only. No D2L account was contacted.");
    setError("");
  };

  const applyPlan = (plan: LmsMergePlan, targetCourseId?: string) => {
    if (!pendingReview) return;
    importLmsCourse(pendingReview.connection, plan.incoming, targetCourseId);
    const remaining = pendingReview.plans.filter((candidate) => candidate.incoming.externalId !== plan.incoming.externalId);
    setPendingReview(remaining.length ? { ...pendingReview, plans: remaining } : null);
    if (!remaining.length) setMessage("Courses and school assessments are up to date.");
  };

  const disconnect = (connection: LmsConnection) => void run(`delete:${connection.id}`, async () => {
    await disconnectLmsConnection(connection.id);
    const next = connections.filter((item) => item.id !== connection.id);
    setConnections(next);
    setLmsConnections(next);
  }, "Connection removed.");

  if (localPreviewEnabled && !user) {
    const previewConnection: LmsConnection = {
      id: "brightspace-local-demo",
      provider: "brightspace",
      baseUrl: "https://fasti.d2l-partners.brightspace.com",
      label: "Fasti D2L Sandbox · local preview",
      status: "needs_setup",
      createdAt: 0,
      updatedAt: 0,
      importedCourseIds: [],
    };
    return (
      <div className="glass rounded-3xl p-4 space-y-3">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <GraduationCap size={19} color="var(--accent-soft)" />
          </span>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold">School connection demo</div>
            <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
              Switch between sample school roles. These are local demo profiles, not D2L accounts; no login or school data is used.
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Demo account">
          {(["student", "instructor", "admin"] as const).map((role) => (
            <Tap key={role} haptic="selection" ariaPressed={demoRole === role} onClick={() => setDemoRole(role)} className="rounded-xl py-2.5 text-[11px] font-semibold capitalize" style={{ background: demoRole === role ? "color-mix(in srgb, var(--accent) 16%, var(--card))" : "var(--fill)", border: "1px solid var(--card-border)" }}>
              {role === "student" ? "Student · Sam" : role === "instructor" ? "Instructor · Lee" : "School admin · Alex"}
            </Tap>
          ))}
        </div>
        <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[13px] font-semibold">{demoRole === "student" ? "Sam Student · demo learner" : demoRole === "instructor" ? "Lee Instructor · demo faculty" : "Alex Admin · demo school administrator"}</div>
          <div className="text-[11px] mt-1" style={{ color: "var(--text-dim)" }}>{demoRole === "student" ? "Connect a school account to bring your own courses into Fasti." : demoRole === "instructor" ? "A teacher can confirm course and assignment details; student data stays scoped to each student’s own authorization." : "A school administrator registers Fasti with the LMS, approves requested access, and sets the school’s connection policy."}</div>
        </div>
        {demoRole === "student" ? <>
        <PrimaryButton onClick={loadLocalBrightspacePreview}>
          <FlaskConical size={15} className="mr-2" /> Load sample Brightspace courses
        </PrimaryButton>
        {localPreviewCourses.map((plan) => {
          const candidate = plan.candidates[0];
          const alreadyConnected = !!candidate?.reasons.includes("already linked");
          return (
            <div key={plan.incoming.externalId} className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="text-[13px] font-semibold">{plan.incoming.code ? `${plan.incoming.code} · ` : ""}{plan.incoming.name}</div>
              <div className="text-[11px] mt-1" style={{ color: "var(--text-dim)" }}>
                {plan.incoming.term} · {plan.incoming.items.length} assignments, exams, and grade items
              </div>
              {alreadyConnected && <div className="text-[11px] font-semibold mt-2 flex items-center gap-1.5" style={{ color: "var(--accent-soft)" }}><Check size={13} /> Already in Fasti and connected to Brightspace</div>}
              <div className="mt-2 space-y-1">
                {plan.incoming.items.map((item) => (
                  <div key={item.externalId} className="text-[11px] flex justify-between gap-3">
                    <span>{item.title}</span>
                    <span className="shrink-0" style={{ color: "var(--text-dim)" }}>{item.date || item.score || item.weight || item.type}</span>
                  </div>
                ))}
              </div>
              {candidate && <div className="text-[10.5px] mt-2" style={{ color: "var(--accent-soft)" }}>Possible match: {candidate.courseCode ? `${candidate.courseCode} · ` : ""}{candidate.courseName} ({plan.confidence})</div>}
              {!alreadyConnected && <div className="flex gap-2 mt-3">
                <Tap
                  haptic="light"
                  onClick={() => {
                    importLmsCourse(previewConnection, plan.incoming, plan.suggestedCourseId || undefined);
                    setLocalPreviewCourses((current) => current.filter((entry) => entry.incoming.externalId !== plan.incoming.externalId));
                    setMessage(`${plan.incoming.name} imported into this local browser profile.`);
                  }}
                  className="flex-1 py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5"
                  style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
                >
                  {candidate ? <><GitMerge size={14} /> Merge into suggested match</> : <><Plus size={14} /> Import locally</>}
                </Tap>
                {candidate && plan.suggestedCourseId && (
                  <Tap
                    haptic="light"
                    onClick={() => {
                      importLmsCourse(previewConnection, plan.incoming);
                      setLocalPreviewCourses((current) => current.filter((entry) => entry.incoming.externalId !== plan.incoming.externalId));
                      setMessage(`${plan.incoming.name} imported as a separate local course.`);
                    }}
                    className="px-3 rounded-xl text-[11px] font-semibold"
                    style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
                  >
                    Import separately
                  </Tap>
                )}
              </div>}
            </div>
          );
        })}
        </> : demoRole === "instructor" ? <div className="rounded-2xl p-3 space-y-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[12px] font-semibold">Instructor preview · MATH 204</div>
          <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>Problem Set 1 · Sep 10 · 20 points</div>
          <div className="text-[11px]" style={{ color: "var(--text-dim)" }}>Integration worksheet · Sep 17 · 10% of course grade</div>
          <div className="text-[10.5px] mt-1" style={{ color: "var(--text-dim)" }}>In a real connection, Fasti requests only the signed-in user’s authorized course data. This demo does not expose a class roster or student records.</div>
        </div> : <div className="rounded-2xl p-3 space-y-2" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[12px] font-semibold">How a real school connects</div>
          {["School confirms its LMS and tenant URL.", "An LMS administrator registers Fasti and approves the requested scopes and callback URL.", "Each learner signs in through the school and grants access.", "Fasti syncs only that learner’s permitted courses; the learner reviews matches before importing."].map((step, index) => <div key={step} className="text-[11px] flex gap-2"><span style={{ color: "var(--accent-soft)" }}>{index + 1}.</span><span style={{ color: "var(--text-dim)" }}>{step}</span></div>)}
          <div className="text-[10.5px] mt-2" style={{ color: "var(--text-dim)" }}>For Brightspace, the school provisions an OAuth application in Manage Extensibility. Credentials stay on the server; Fasti never asks learners for their school password. This preview is not connected to the sandbox.</div>
        </div>}
        {message && <div className="rounded-2xl p-3 text-[12px]" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))" }}>{message}</div>}
      </div>
    );
  }

  if (!user) {
    return (
      <div className="glass rounded-3xl p-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <GraduationCap size={19} color="var(--accent-soft)" />
          </span>
          <div>
            <div className="text-[14px] font-semibold">Connect your school platform</div>
            <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
              Sign in to Fasti first so a connection can be kept private and available across devices.
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="glass rounded-3xl p-4 space-y-3">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-2xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
            <GraduationCap size={19} color="var(--accent-soft)" />
          </span>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold">Connect your school platform</div>
            <div className="text-[12px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
              Bring in courses, assignments, due dates, and grades. Fasti uses read-only access and never asks for your school password.
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {LMS_PROVIDERS.map((item) => {
            const active = item.id === provider;
            return (
              <Tap
                key={item.id}
                haptic="selection"
                ariaPressed={active}
                onClick={() => { setInstitutionId(""); setProvider(item.id); }}
                className="min-h-[56px] rounded-2xl px-3 py-2 text-left"
                style={{ background: active ? "color-mix(in srgb, var(--accent) 13%, var(--card))" : "var(--fill)", border: active ? "1px solid color-mix(in srgb, var(--accent) 46%, var(--card-border))" : "1px solid var(--card-border)" }}
              >
                <span className="block text-[13px] font-semibold">{item.name}</span>
                <span className="block text-[10.5px] mt-0.5 truncate" style={{ color: "var(--text-dim)" }}>{item.id === "studium" ? "UdeM / Moodle" : item.authMode === "oauth" ? "School sign-in" : "Moodle services"}</span>
              </Tap>
            );
          })}
        </div>

        <div className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
          <div className="text-[13px] font-semibold">{definition.name}</div>
          <div className="text-[11.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>{definition.description}</div>
          <label className="block text-[11px] font-semibold mt-3 mb-1.5">School or university preset</label>
          <select
            value={institutionId}
            onChange={(event) => chooseInstitution(event.target.value)}
            className="w-full rounded-xl px-3 py-3 text-[13px] outline-none"
            style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
          >
            <option value="">My school is not listed</option>
            <optgroup label="Canada">
              {LMS_INSTITUTION_TARGETS.filter((item) => item.region === "canada").map((item) => (
                <option key={item.id} value={item.id}>{item.name} · {item.platform}</option>
              ))}
            </optgroup>
            <optgroup label="United States starter set">
              {LMS_INSTITUTION_TARGETS.filter((item) => item.region === "united-states").map((item) => (
                <option key={item.id} value={item.id}>{item.name} · {item.platform}</option>
              ))}
            </optgroup>
          </select>
          <label className="block text-[11px] font-semibold mt-3 mb-1.5">School platform URL</label>
          <input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            placeholder={definition.placeholder}
            inputMode="url"
            autoCapitalize="none"
            className="w-full rounded-xl px-3 py-3 text-[13px] outline-none"
            style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
          />
          <label className="block text-[11px] font-semibold mt-3 mb-1.5">Label (optional)</label>
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder={definition.name}
            className="w-full rounded-xl px-3 py-3 text-[13px] outline-none"
            style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}
          />
          <div className="flex items-start gap-2 mt-3 text-[11.5px] leading-snug" style={{ color: "var(--text-dim)" }}>
            <AlertTriangle size={14} className="shrink-0 mt-0.5" color="#ffb454" />
            <span>{definition.setupNote}</span>
          </div>
          <div className="mt-3">
            <PrimaryButton onClick={connect} loading={busy === "connect"} disabled={!!busy}>
              <Link2 size={16} className="mr-2" /> Save connection
            </PrimaryButton>
          </div>
        </div>
      </div>

      {connections.length > 0 && (
        <div className="glass rounded-3xl p-4 space-y-2">
          <div className="text-[11px] uppercase tracking-wide font-semibold" style={{ color: "var(--text-dim)" }}>Saved connections</div>
          {connections.map((connection) => (
            <div key={connection.id} className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
              <div className="flex items-start gap-3">
                <span className="w-8 h-8 rounded-xl flex items-center justify-center shrink-0" style={{ background: connection.status === "connected" ? "rgba(52,211,153,0.15)" : "rgba(255,180,84,0.15)" }}>
                  {connection.status === "connected" ? <Check size={15} color="#34d399" /> : <AlertTriangle size={15} color="#ffb454" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold">{connection.label}</div>
                  <div className="text-[11px] truncate mt-0.5" style={{ color: "var(--text-dim)" }}>{providerTitle(connection.provider)} · {connection.baseUrl}</div>
                  <div className="text-[11px] mt-1" style={{ color: connection.status === "connected" ? "#34d399" : "#ffb454" }}>
                    {connection.status === "connected" ? "Ready to sync" : "Provider setup required"}
                  </div>
                </div>
              </div>
              <div className="flex gap-2 mt-3">
                <Tap haptic="light" disabled={!!busy} onClick={() => sync(connection)} className="flex-1 py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                  <RefreshCw size={13} className={busy === `sync:${connection.id}` ? "animate-spin" : ""} /> Sync
                </Tap>
                <Tap haptic="light" disabled={!!busy} onClick={() => disconnect(connection)} ariaLabel={`Remove ${providerTitle(connection.provider)} connection`} className="w-11 py-2.5 rounded-xl flex items-center justify-center" style={{ background: "rgba(255,80,80,0.1)", color: "#ff8b8b" }}>
                  <Trash2 size={14} />
                </Tap>
              </div>
              {import.meta.env.DEV && (
                <Tap haptic="light" disabled={!!busy} onClick={() => previewDemo(connection)} className="w-full mt-2 py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "color-mix(in srgb, var(--accent) 10%, var(--card))", border: "1px solid color-mix(in srgb, var(--accent) 28%, var(--card-border))", color: "var(--accent-soft)" }}>
                  <FlaskConical size={13} /> Preview sample sync locally
                </Tap>
              )}
            </div>
          ))}
        </div>
      )}

      {pendingReview && (
        <div className="glass rounded-3xl p-4 space-y-3">
          <div className="flex items-start gap-3">
            <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0" style={{ background: "color-mix(in srgb, var(--accent) 16%, transparent)" }}>
              <GitMerge size={17} color="var(--accent-soft)" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-semibold">Review course matches</div>
              <div className="text-[11.5px] mt-1 leading-snug" style={{ color: "var(--text-dim)" }}>
                Fasti found {pendingReview.plans.length} course{pendingReview.plans.length === 1 ? "" : "s"}. Confirm a match before school data is merged into your workspace.
              </div>
            </div>
            <Tap haptic="light" onClick={() => setPendingReview(null)} ariaLabel="Close course match review" className="w-8 h-8 rounded-xl flex items-center justify-center" style={{ background: "var(--fill)" }}>
              <X size={15} />
            </Tap>
          </div>

          <div className="space-y-2">
            {pendingReview.plans.map((plan) => {
              const candidate = plan.candidates[0];
              const hasSuggestion = !!plan.suggestedCourseId && !!candidate;
              const alreadyConnected = !!candidate?.reasons.includes("already linked");
              return (
                <div key={plan.incoming.externalId} className="rounded-2xl p-3" style={{ background: "var(--fill)", border: "1px solid var(--card-border)" }}>
                  <div className="text-[13px] font-semibold">{plan.incoming.code ? `${plan.incoming.code} · ` : ""}{plan.incoming.name}</div>
                  <div className="text-[11px] mt-1" style={{ color: "var(--text-dim)" }}>
                    {plan.incoming.items.length} normalized item{plan.incoming.items.length === 1 ? "" : "s"} including grades, assignments, and exams.
                  </div>
                  {alreadyConnected && <div className="text-[11px] font-semibold mt-2 flex items-center gap-1.5" style={{ color: "var(--accent-soft)" }}><Check size={13} /> Already in Fasti and connected to {providerTitle(pendingReview.connection.provider)}</div>}
                  {hasSuggestion ? (
                    <>
                      <div className="text-[11.5px] mt-2">Suggested match: <strong>{candidate.courseCode ? `${candidate.courseCode} · ` : ""}{candidate.courseName}</strong></div>
                      <div className="text-[10.5px] mt-1" style={{ color: "var(--text-dim)" }}>{candidate.reasons.join(" · ")} · {plan.confidence}</div>
                      <div className="flex gap-2 mt-3">
                        <Tap haptic="light" onClick={() => applyPlan(plan, candidate.courseId)} className="flex-1 py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--accent)", color: "white" }}>
                          <GitMerge size={14} /> Merge into this course
                        </Tap>
                        <Tap haptic="light" onClick={() => applyPlan(plan)} className="w-11 rounded-xl flex items-center justify-center" ariaLabel="Import as a separate course" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                          <Plus size={15} />
                        </Tap>
                      </div>
                    </>
                  ) : (
                    <Tap haptic="light" onClick={() => applyPlan(plan)} className="w-full mt-3 py-2.5 rounded-xl text-[12px] font-semibold flex items-center justify-center gap-1.5" style={{ background: "var(--card)", border: "1px solid var(--card-border)" }}>
                      <Plus size={14} /> Import as a new course
                    </Tap>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {(message || error) && (
        <div className="rounded-2xl p-3 text-[12px] leading-snug" style={{ background: error ? "rgba(255,80,80,0.1)" : "color-mix(in srgb, var(--accent) 10%, var(--card))", color: error ? "#ff9b9b" : "var(--text)" }}>
          {error || message}
        </div>
      )}
    </div>
  );
}
