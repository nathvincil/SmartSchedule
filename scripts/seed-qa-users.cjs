#!/usr/bin/env node
/* eslint-disable no-console */
/**
 * Seed real QA accounts for cross-account sharing/planner testing.
 *
 * This script intentionally depends on firebase-admin but the app does not.
 * Run with:
 *   NODE_PATH=/tmp/fasti-qa-provision/node_modules node scripts/seed-qa-users.cjs
 *
 * It only removes/replaces records whose ids start with QA_PREFIX.
 */
const { createHash, randomBytes } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || "ai-studio-applet-webapp-b5618";
const DATABASE_ID = process.env.FIRESTORE_DATABASE || "smartschedule";
const QA_PREFIX = process.env.QA_PREFIX || `qa_${new Date().toISOString().slice(0, 10).replace(/-/g, "")}_${Date.now().toString(36).slice(-5)}`;

function qaShareIds(prefix) {
  return [
    `${prefix}_ess_work_to_nath`,
    `${prefix}_nath_social_school_to_ess`,
  ];
}

const QA_SHARE_IDS = qaShareIds(QA_PREFIX);

function isQaKey(value) {
  return String(value || "").includes("qa_");
}

const USERS = {
  ess: {
    email: "essoussena@gmail.com",
    displayName: "essoussena",
    handle: "nate",
  },
  nath: {
    email: "nathvincil@gmail.com",
    displayName: "nathvincil",
    handle: "nathvincil",
  },
};

const app = initializeApp({ projectId: PROJECT_ID });
const auth = getAuth(app);
const db = getFirestore(app, DATABASE_ID);
db.settings({ preferRest: true });

function isoNow() {
  return new Date().toISOString();
}

function hashId(raw) {
  return createHash("sha256").update(raw).digest("hex").slice(0, 24);
}

function appUserHash(uid) {
  return hashId(`rc:${uid}`);
}

function revision() {
  return `${Date.now()}_${QA_PREFIX}_${randomBytes(4).toString("hex")}`;
}

function syncRef(uid) {
  return db.collection("apps").doc("smartschedule").collection("users").doc(uid).collection("sync").doc("state");
}

function parsePayload(payload) {
  try {
    const raw = typeof payload === "string" && payload.trim() ? JSON.parse(payload) : {};
    const state = raw && raw.state && typeof raw.state === "object" && !Array.isArray(raw.state)
      ? raw.state
      : raw && typeof raw === "object" && !Array.isArray(raw)
        ? raw
        : {};
    const deleted = raw && raw.deleted && typeof raw.deleted === "object" && !Array.isArray(raw.deleted) ? raw.deleted : {};
    const version = typeof raw.version === "number" ? raw.version : 0;
    return { state: { ...state }, deleted, version };
  } catch {
    return { state: {}, deleted: {}, version: 0 };
  }
}

function cleanQaEvents(events) {
  return Array.isArray(events) ? events.filter((event) => {
    const id = String(event?.id || "");
    return !id.startsWith("qa_");
  }) : [];
}

function cleanQaDeleted(deleted) {
  const out = {};
  if (!deleted || typeof deleted !== "object" || Array.isArray(deleted)) return out;
  for (const [bucket, values] of Object.entries(deleted)) {
    if (!values || typeof values !== "object" || Array.isArray(values)) continue;
    const clean = {};
    for (const [id, ts] of Object.entries(values)) {
      if (!isQaKey(id)) clean[id] = ts;
    }
    if (Object.keys(clean).length) out[bucket] = clean;
  }
  return out;
}

function event(id, patch) {
  return {
    id: `${QA_PREFIX}_${id}`,
    title: "Untitled",
    category: "other",
    date: "2026-07-14",
    start: "09:00",
    end: "10:00",
    ...patch,
  };
}

function seedEventsFor(userKey) {
  if (userKey === "ess") {
    return [
      event("ess_work_mon_13", {
        title: "BX286",
        category: "work",
        date: "2026-07-13",
        start: "10:45",
        end: "18:15",
        color: "#20d3c2",
        importJobId: `${QA_PREFIX}_work_import`,
        importLabel: "QA Work shifts",
        workProfileId: `${QA_PREFIX}_job_bx286`,
        payRate: 18.5,
        tasks: [
          { id: `${QA_PREFIX}_task_uniform`, text: "Bring uniform", done: false },
          { id: `${QA_PREFIX}_task_close`, text: "Close register", done: false },
        ],
      }),
      event("ess_work_tue_14", {
        title: "BX286",
        category: "work",
        date: "2026-07-14",
        start: "10:45",
        end: "18:15",
        color: "#20d3c2",
        importJobId: `${QA_PREFIX}_work_import`,
        importLabel: "QA Work shifts",
        workProfileId: `${QA_PREFIX}_job_bx286`,
        payRate: 18.5,
      }),
      event("ess_engr_tue_14", {
        title: "ENGR 213 LEC",
        category: "school",
        date: "2026-07-14",
        start: "08:15",
        end: "09:45",
        color: "#6966f5",
        courseId: `${QA_PREFIX}_course_engr213`,
        tags: ["lecture"],
      }),
      event("ess_pec_tue_14", {
        title: "Pec/chest",
        category: "fitness",
        date: "2026-07-14",
        start: "00:00",
        end: "23:59",
        allDay: true,
        color: "#f472d0",
      }),
      event("ess_work_wed_15", {
        title: "BX286",
        category: "work",
        date: "2026-07-15",
        start: "15:00",
        end: "21:15",
        color: "#20d3c2",
        importJobId: `${QA_PREFIX}_work_import`,
        importLabel: "QA Work shifts",
        workProfileId: `${QA_PREFIX}_job_bx286`,
        payRate: 18.5,
      }),
      event("ess_work_thu_16", {
        title: "Cafe coverage",
        category: "work",
        date: "2026-07-16",
        start: "12:30",
        end: "16:00",
        color: "#2dd4bf",
        importJobId: `${QA_PREFIX}_work_import`,
        importLabel: "QA Work shifts",
        workProfileId: `${QA_PREFIX}_job_bx286`,
        payRate: 18.5,
      }),
      event("ess_family_sat_18", {
        title: "Family dinner",
        category: "family",
        date: "2026-07-18",
        start: "18:00",
        end: "20:00",
        color: "#fb7185",
        location: "Home",
        notes: "QA event: should stay private unless location/notes sharing is enabled.",
      }),
      event("ess_recurring_work_aug", {
        title: "Work",
        category: "work",
        date: "2026-08-03",
        start: "08:30",
        end: "16:30",
        recurrence: "daily",
        recurrenceEnd: "2026-08-31",
        color: "#22d3c5",
        importJobId: `${QA_PREFIX}_work_import`,
        importLabel: "QA Work shifts",
        tags: ["weekday", "qa"],
      }),
    ];
  }
  return [
    event("nath_hangout_tue_14", {
      title: "Hangout",
      category: "social",
      date: "2026-07-14",
      start: "08:00",
      end: "14:00",
      color: "#94a3b8",
      tags: ["qa-overlap"],
      tasks: [{ id: `${QA_PREFIX}_task_snacks`, text: "Pick a spot", done: false }],
    }),
    event("nath_work_tue_14", {
      title: "BX286",
      category: "work",
      date: "2026-07-14",
      start: "15:00",
      end: "21:15",
      color: "#20d3c2",
      importJobId: `${QA_PREFIX}_nath_work_import`,
      importLabel: "QA Nath work shifts",
      workProfileId: `${QA_PREFIX}_job_bx286`,
      payRate: 18.5,
    }),
    event("nath_gym_tue_14", {
      title: "Gym Session",
      category: "fitness",
      date: "2026-07-14",
      start: "21:15",
      end: "22:15",
      color: "#fb5a91",
    }),
    event("nath_study_wed_15", {
      title: "BX286 midterm review",
      category: "school",
      date: "2026-07-15",
      start: "10:00",
      end: "11:30",
      color: "#60a5fa",
      courseId: `${QA_PREFIX}_course_bx286`,
      tasks: [
        { id: `${QA_PREFIX}_task_ch1`, text: "Review chapter 1", done: false },
        { id: `${QA_PREFIX}_task_quiz`, text: "Redo quiz mistakes", done: false },
      ],
    }),
    event("nath_personal_thu_16", {
      title: "Doctor appointment",
      category: "health",
      date: "2026-07-16",
      start: "11:00",
      end: "12:00",
      color: "#34d399",
      location: "Clinic",
      notes: "QA private event.",
    }),
    event("nath_project_fri_17", {
      title: "Course project sprint",
      category: "project",
      date: "2026-07-17",
      start: "13:00",
      end: "16:00",
      color: "#a78bfa",
      priority: "important",
      tags: ["focus", "qa"],
    }),
  ];
}

function addSupportState(userKey, state) {
  state.onboarded = true;
  state.areas = Array.isArray(state.areas) && state.areas.length ? state.areas : ["school", "work", "fitness", "social"];
  state.goals = state.goals && typeof state.goals === "object" ? state.goals : {
    sleepTarget: 8,
    maxWorkHours: 35,
    studyTarget: 12,
    wage: 18.5,
    commuteBuffer: 20,
    commuteMethod: "transit",
  };
  state.userProfile = {
    ...(state.userProfile && typeof state.userProfile === "object" ? state.userProfile : {}),
    name: userKey === "ess" ? "Essoussena" : "Nath",
    region: "CA",
  };
  state.courses = [
    ...Array.isArray(state.courses) ? state.courses.filter((course) => !String(course?.id || "").startsWith(`${QA_PREFIX}_`)) : [],
    ...(userKey === "ess"
      ? [{ id: `${QA_PREFIX}_course_engr213`, code: "ENGR 213", name: "Engineering economy", term: "Summer 2026", color: "#6966f5", priority: "normal", weeklyStudyHours: 3, createdAt: Date.now(), updatedAt: Date.now() }]
      : [{ id: `${QA_PREFIX}_course_bx286`, code: "BX286", name: "Business stats", term: "Summer 2026", color: "#60a5fa", priority: "important", weeklyStudyHours: 5, createdAt: Date.now(), updatedAt: Date.now() }]),
  ];
  state.investmentProfile = {
    currentWealth: 250,
    payRegion: "quebec",
    investPayPct: 10,
    investCommissionPct: 25,
    annualReturnPct: 7,
    years: 5,
    workProfiles: [{
      id: `${QA_PREFIX}_job_bx286`,
      name: "BX286",
      color: "#20d3c2",
      wage: 18.5,
      sourceLabels: [userKey === "ess" ? "QA Work shifts" : "QA Nath work shifts"],
      active: true,
    }],
    paySchedule: { enabled: true, frequency: "biweekly", anchorDate: "2026-07-18", semiDays: [15, 31], monthlyDay: 31, lagDays: 0 },
    updatedAt: Date.now(),
  };
  for (const key of ["expenses", "debts", "userGoals", "importJobs", "courseSources", "courseItems", "comments", "links", "history", "checkIns"]) {
    if (!Array.isArray(state[key])) state[key] = [];
  }
  if (!state.syllabi || typeof state.syllabi !== "object") state.syllabi = {};
  if (!state.featurePrompts || typeof state.featurePrompts !== "object") state.featurePrompts = {};
  return state;
}

async function seedCloudState(uid, userKey) {
  const ref = syncRef(uid);
  const snap = await ref.get();
  const current = parsePayload(snap.data()?.payload);
  const state = addSupportState(userKey, current.state);
  state.events = [...cleanQaEvents(state.events), ...seedEventsFor(userKey)];
  const payload = JSON.stringify({ state, deleted: cleanQaDeleted(current.deleted), version: current.version || 0 });
  const rev = revision();
  await ref.set({
    payload,
    revision: rev,
    deviceId: QA_PREFIX,
    clientUpdatedAt: Date.now(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: false });
  return { eventCount: state.events.length, seedCount: seedEventsFor(userKey).length, revision: rev };
}

function projectEvent(event, filter) {
  if (!event || !event.id) return null;
  if (filter.categories?.length && !filter.categories.includes(event.category)) return null;
  if (filter.importJobIds?.length && !filter.importJobIds.includes(event.importJobId)) return null;
  if (filter.dateFrom && event.date < filter.dateFrom) return null;
  if (filter.dateTo && event.date > filter.dateTo) return null;
  if (filter.onlyEventIds?.length && !filter.onlyEventIds.includes(event.id)) return null;
  if (filter.excludeEventIds?.includes(event.id)) return null;
  const base = ["id", "title", "category", "date", "start", "end", "allDay", "reminder", "reminderLeadMinutes", "color", "recurrence", "recurrenceEnd", "recurrenceStepDays", "exDates", "priority", "tags", "cancelled"];
  const out = {};
  for (const key of base) if (event[key] !== undefined && event[key] !== null && event[key] !== "") out[key] = event[key];
  if (filter.includeTasks && event.tasks) out.tasks = event.tasks;
  if (filter.includeNotes && event.notes) out.notes = event.notes;
  if (filter.includeLocation && event.location) out.location = event.location;
  return out;
}

async function deleteQueryBatch(query) {
  const snap = await query.get();
  if (snap.empty) return 0;
  let batch = db.batch();
  let count = 0;
  let total = 0;
  for (const doc of snap.docs) {
    batch.delete(doc.ref);
    count += 1;
    total += 1;
    if (count >= 450) {
      await batch.commit();
      batch = db.batch();
      count = 0;
    }
  }
  if (count) await batch.commit();
  return total;
}

async function clearQaShareDocs() {
  let removed = 0;
  for (const collectionName of ["share_grants", "share_offers", "share_events", "share_tombstones", "share_proposals", "chat_messages", "chat_threads"]) {
    removed += await deleteQueryBatch(db.collection(collectionName).where("qaSeed", ">=", "qa_").where("qaSeed", "<", "qb").limit(5000));
  }
  for (const shareId of QA_SHARE_IDS) {
    for (const collectionName of ["share_events", "share_tombstones", "share_offers", "share_proposals"]) {
      removed += await deleteQueryBatch(db.collection(collectionName).where("shareId", "==", shareId).limit(5000));
    }
    const grant = db.collection("share_grants").doc(shareId);
    if ((await grant.get()).exists) {
      await grant.delete();
      removed += 1;
    }
  }
  return removed;
}

async function createShare({ shareId, ownerUid, recipientUid, filter, permissions, events }) {
  const now = isoNow();
  const projected = events.map((item) => projectEvent(item, filter)).filter(Boolean);
  const batch = db.batch();
  batch.set(db.collection("share_grants").doc(shareId), {
    shareId,
    ownerUid,
    audience: { type: "user", uids: [recipientUid] },
    filter,
    permissions,
    autoSync: true,
    status: "active",
    rev: 1,
    eventCount: projected.length,
    createdAt: now,
    updatedAt: now,
    qaSeed: QA_PREFIX,
  }, { merge: false });
  batch.set(db.collection("share_offers").doc(`${shareId}__${recipientUid}`), {
    id: `${shareId}__${recipientUid}`,
    shareId,
    ownerUid,
    recipientUid,
    status: "accepted",
    createdAt: now,
    updatedAt: now,
    qaSeed: QA_PREFIX,
  }, { merge: false });
  for (const item of projected) {
    batch.set(db.collection("share_events").doc(`${shareId}__${item.id}`), {
      shareId,
      ownerUid,
      recipientUids: [recipientUid],
      event: item,
      updatedAt: now,
      rev: 1,
      qaSeed: QA_PREFIX,
    }, { merge: false });
  }
  await batch.commit();
  return projected.length;
}

async function grantPro(user) {
  const existingClaims = user.customClaims || {};
  await auth.setCustomUserClaims(user.uid, {
    ...existingClaims,
    fastiTier: "pro",
    subscriptionTier: "pro",
    tier: "pro",
    entitlements: { ...(existingClaims.entitlements || {}), Pro: true },
  });
  const id = `rc_${appUserHash(user.uid)}`;
  await db.collection("server_entitlements").doc(id).set({
    id,
    appUserIdHash: appUserHash(user.uid),
    tier: "pro",
    productId: "qa_pro_seed",
    store: "qa",
    environment: "production",
    expiresAt: "2027-07-12T00:00:00.000Z",
    source: "revenuecat",
    lastEventType: "QA_PROVISION",
    updatedAt: isoNow(),
  }, { merge: true });
}

async function upsertProfile(user, input) {
  const now = isoNow();
  await db.collection("social_profiles").doc(user.uid).set({
    uid: user.uid,
    displayName: input.displayName,
    handle: input.handle,
    discoverableByEmail: true,
    createdAt: now,
    updatedAt: now,
  }, { merge: true });
  await db.collection("social_handles").doc(input.handle).set({
    uid: user.uid,
    handle: input.handle,
    updatedAt: now,
  }, { merge: true });
  const emailHash = createHash("sha256").update(`email:${user.email.toLowerCase()}`).digest("hex");
  await db.collection("social_contact_index").doc(emailHash).set({ uid: user.uid, updatedAt: now }, { merge: true });
}

async function ensureAcceptedConnection(uidA, uidB, requestedBy) {
  const now = isoNow();
  const [a, b] = [uidA, uidB].sort();
  const pairId = `${a}_${b}`;
  await db.collection("social_connections").doc(pairId).set({
    pairId,
    a,
    b,
    requestedBy,
    status: "accepted",
    createdAt: now,
    updatedAt: now,
  }, { merge: true });
  for (const uid of [uidA, uidB]) {
    await db.collection("social_inbox").doc(uid).set({ uid, updatedAt: now }, { merge: true });
  }
}

async function main() {
  const ess = await auth.getUserByEmail(USERS.ess.email);
  const nath = await auth.getUserByEmail(USERS.nath.email);
  for (const user of [ess, nath]) await grantPro(user);
  await upsertProfile(ess, USERS.ess);
  await upsertProfile(nath, USERS.nath);
  await ensureAcceptedConnection(ess.uid, nath.uid, ess.uid);
  const removed = await clearQaShareDocs();
  const essCloud = await seedCloudState(ess.uid, "ess");
  const nathCloud = await seedCloudState(nath.uid, "nath");
  const essEvents = seedEventsFor("ess");
  const nathEvents = seedEventsFor("nath");
  const essToNath = await createShare({
    shareId: `${QA_PREFIX}_ess_work_to_nath`,
    ownerUid: ess.uid,
    recipientUid: nath.uid,
    filter: {
      onlyEventIds: [
        `${QA_PREFIX}_ess_work_mon_13`,
        `${QA_PREFIX}_ess_work_tue_14`,
        `${QA_PREFIX}_ess_work_wed_15`,
        `${QA_PREFIX}_ess_work_thu_16`,
        `${QA_PREFIX}_ess_recurring_work_aug`,
      ],
      dateFrom: "2026-07-13",
      dateTo: "2026-08-31",
      includeTasks: true,
    },
    permissions: { edit: true, del: true },
    events: essEvents,
  });
  const nathToEss = await createShare({
    shareId: `${QA_PREFIX}_nath_social_school_to_ess`,
    ownerUid: nath.uid,
    recipientUid: ess.uid,
    filter: {
      onlyEventIds: [`${QA_PREFIX}_nath_hangout_tue_14`, `${QA_PREFIX}_nath_study_wed_15`],
      dateFrom: "2026-07-14",
      dateTo: "2026-07-20",
      includeTasks: true,
    },
    permissions: { edit: true, del: true },
    events: nathEvents,
  });
  console.log(JSON.stringify({
    ok: true,
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    qaPrefix: QA_PREFIX,
    removedQaDocs: removed,
    users: [
      { email: ess.email, uid: ess.uid, displayName: USERS.ess.displayName, handle: USERS.ess.handle, pro: true, cloudSeeded: essCloud },
      { email: nath.email, uid: nath.uid, displayName: USERS.nath.displayName, handle: USERS.nath.handle, pro: true, cloudSeeded: nathCloud },
    ],
    shares: [
      { shareId: `${QA_PREFIX}_ess_work_to_nath`, owner: USERS.ess.handle, recipient: USERS.nath.handle, projectedEvents: essToNath, permissions: { edit: true, del: true } },
      { shareId: `${QA_PREFIX}_nath_social_school_to_ess`, owner: USERS.nath.handle, recipient: USERS.ess.handle, projectedEvents: nathToEss, permissions: { edit: true, del: true } },
    ],
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
