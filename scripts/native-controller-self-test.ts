import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build, type Plugin } from "esbuild";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const HARNESS_KEY = "__fastiNativeControllerSelfTest";
const FIXED_NOW = Date.parse("2026-07-13T16:00:00.000Z");
let bundleSequence = 0;

type AnyFn = (...args: any[]) => any;
type HarnessGlobals = Record<string, any>;

function harnessGlobals(): HarnessGlobals {
  return globalThis as HarnessGlobals;
}

async function compileModule(entry: string, mocks: Record<string, string>) {
  const plugin: Plugin = {
    name: "native-controller-self-test-mocks",
    setup(builder) {
      builder.onResolve({ filter: /.*/ }, (args) => (
        Object.prototype.hasOwnProperty.call(mocks, args.path)
          ? { path: args.path, namespace: "native-controller-mock" }
          : args.namespace === "native-controller-mock" && path.isAbsolute(args.path)
          ? { path: args.path, namespace: "file" }
          : undefined
      ));
      builder.onLoad({ filter: /.*/, namespace: "native-controller-mock" }, (args) => ({
        contents: mocks[args.path],
        loader: "ts",
      }));
    },
  };
  const result = await build({
    absWorkingDir: ROOT,
    entryPoints: [entry],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    write: false,
    plugins: [plugin],
    logLevel: "silent",
  });
  const source = result.outputFiles[0]?.text;
  assert.ok(source, `esbuild produced output for ${entry}`);
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}#${bundleSequence++}`;
  return () => import(url);
}

const harnessAccessor = `
const harness = () => globalThis.${HARNESS_KEY};
`;

const reactMock = `${harnessAccessor}
export const useEffect = (effect, deps) => harness().hooks.useEffect(effect, deps);
export const useRef = (initial) => harness().hooks.useRef(initial);
export const useCallback = (callback, deps) => harness().hooks.useCallback(callback, deps);
export const useState = (initial) => harness().hooks.useState(initial);
`;

const storeMock = `${harnessAccessor}
import { annotateCombinations } from ${JSON.stringify(path.join(ROOT, "src/lib/eventCombinations.ts"))};
let combinationCache;
export function selectCombinedOwnEvents(state) {
  if (combinationCache?.events === state.events && combinationCache?.groups === state.eventCombinations) return combinationCache.result;
  const result = annotateCombinations(state.events, state.eventCombinations);
  combinationCache = { events: state.events, groups: state.eventCombinations, result };
  return result;
}
export function useStore(selector) { return selector(harness().store); }
useStore.getState = () => harness().store;
useStore.subscribe = () => () => {};
export const normalizeRetention = (value) => value || { streakDates: [] };
export const normalizeInvestmentProfile = (value) => value || {};
export const normalizeSharedEventLocalOverrides = (value) => value || {};
export const TODAY_CARDS_VERSION = 5;
export const migrateTodayCards = (ids) => ids || ["upnext", "launch"];
export const migrateBottomTabs = (ids, opts) => (opts && opts.forcedResetApplied
  ? (ids || [])
  : ["home", "calendar", "courses", "people", "assistant"]);
`;

function sameDeps(left?: unknown[], right?: unknown[]): boolean {
  return !!left && !!right && left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
}

class HookRuntime {
  private slots: Array<any> = [];
  private cursor = 0;
  private pendingEffects: Array<{ index: number; effect: AnyFn; deps?: unknown[] }> = [];

  useRef<T>(initial: T): { current: T } {
    const index = this.cursor++;
    if (!this.slots[index]) this.slots[index] = { kind: "ref", value: { current: initial } };
    return this.slots[index].value;
  }

  useCallback<T extends AnyFn>(callback: T, deps?: unknown[]): T {
    const index = this.cursor++;
    const slot = this.slots[index];
    if (!slot || !sameDeps(slot.deps, deps)) this.slots[index] = { kind: "callback", value: callback, deps };
    return this.slots[index].value;
  }

  useState<T>(initial: T | (() => T)): [T, (value: T | ((current: T) => T)) => void] {
    const index = this.cursor++;
    if (!this.slots[index]) {
      this.slots[index] = { kind: "state", value: typeof initial === "function" ? (initial as AnyFn)() : initial };
    }
    const setValue = (value: T | ((current: T) => T)) => {
      this.slots[index].value = typeof value === "function" ? (value as AnyFn)(this.slots[index].value) : value;
    };
    return [this.slots[index].value, setValue];
  }

  useEffect(effect: AnyFn, deps?: unknown[]): void {
    const index = this.cursor++;
    const slot = this.slots[index];
    if (!slot || !sameDeps(slot.deps, deps)) this.pendingEffects.push({ index, effect, deps });
  }

  render(component: AnyFn, props?: unknown): void {
    this.cursor = 0;
    this.pendingEffects = [];
    component(props);
    for (const pending of this.pendingEffects) {
      const previous = this.slots[pending.index];
      previous?.cleanup?.();
      const cleanup = pending.effect();
      this.slots[pending.index] = { kind: "effect", deps: pending.deps, cleanup };
    }
  }

  unmount(): void {
    for (const slot of this.slots) slot?.cleanup?.();
    this.slots = [];
  }
}

type TimerTask = { id: number; at: number; callback: AnyFn; args: unknown[]; interval?: number };

class FakeClock {
  now = FIXED_NOW;
  private nextId = 1;
  private tasks = new Map<number, TimerTask>();

  setTimeout = (callback: AnyFn, delay = 0, ...args: unknown[]): number => this.add(callback, delay, args);
  setInterval = (callback: AnyFn, delay = 0, ...args: unknown[]): number => this.add(callback, delay, args, Math.max(1, Number(delay) || 0));
  clearTimer = (id: number): void => { this.tasks.delete(Number(id)); };

  private add(callback: AnyFn, delay: number, args: unknown[], interval?: number): number {
    const id = this.nextId++;
    this.tasks.set(id, { id, at: this.now + Math.max(0, Number(delay) || 0), callback, args, interval });
    return id;
  }

  advance(ms: number): void {
    const target = this.now + ms;
    while (true) {
      const next = [...this.tasks.values()]
        .filter((task) => task.at <= target)
        .sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!next) break;
      this.now = next.at;
      if (next.interval) next.at += next.interval;
      else this.tasks.delete(next.id);
      next.callback(...next.args);
    }
    this.now = target;
  }

  pendingCount(): number {
    return this.tasks.size;
  }
}

class FakeEventTarget {
  private listeners = new Map<string, Set<AnyFn>>();

  addEventListener(type: string, listener: AnyFn): void {
    const listeners = this.listeners.get(type) || new Set<AnyFn>();
    listeners.add(listener);
    this.listeners.set(type, listeners);
  }

  removeEventListener(type: string, listener: AnyFn): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    for (const listener of [...(this.listeners.get(event.type) || [])]) listener(event);
    return true;
  }

  emit(type: string): void {
    this.dispatchEvent(new Event(type));
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size || 0;
  }
}

class FakeDocument extends FakeEventTarget {
  visibilityState: DocumentVisibilityState = "visible";
}

class FakeWindow extends FakeEventTarget {
  readonly events: Event[] = [];

  constructor(private clock: FakeClock) {
    super();
  }

  setTimeout = (...args: Parameters<FakeClock["setTimeout"]>) => this.clock.setTimeout(...args);
  clearTimeout = (id: number) => this.clock.clearTimer(id);
  setInterval = (...args: Parameters<FakeClock["setInterval"]>) => this.clock.setInterval(...args);
  clearInterval = (id: number) => this.clock.clearTimer(id);

  override dispatchEvent(event: Event): boolean {
    this.events.push(event);
    return super.dispatchEvent(event);
  }
}

class MemoryStorage {
  private values = new Map<string, string>();
  getItem = (key: string): string | null => this.values.get(key) ?? null;
  setItem = (key: string, value: string): void => { this.values.set(key, String(value)); };
  removeItem = (key: string): void => { this.values.delete(key); };
  clear = (): void => { this.values.clear(); };
}

type TestEnvironment = {
  clock: FakeClock;
  document: FakeDocument;
  window: FakeWindow;
  storage: MemoryStorage;
  restore: () => void;
};

function installEnvironment(): TestEnvironment {
  const globals = harnessGlobals();
  const original = {
    window: globals.window,
    document: globals.document,
    localStorage: globals.localStorage,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
    dateNow: Date.now,
  };
  const clock = new FakeClock();
  const document = new FakeDocument();
  const storage = new MemoryStorage();
  const window = new FakeWindow(clock);
  (window as any).localStorage = storage;
  globals.window = window;
  globals.document = document;
  globals.localStorage = storage;
  globals.setTimeout = clock.setTimeout;
  globals.clearTimeout = clock.clearTimer;
  globals.setInterval = clock.setInterval;
  globals.clearInterval = clock.clearTimer;
  Date.now = () => clock.now;
  return {
    clock,
    document,
    window,
    storage,
    restore: () => {
      globals.window = original.window;
      globals.document = original.document;
      globals.localStorage = original.localStorage;
      globals.setTimeout = original.setTimeout;
      globals.clearTimeout = original.clearTimeout;
      globals.setInterval = original.setInterval;
      globals.clearInterval = original.clearInterval;
      Date.now = original.dateNow;
      delete globals[HARNESS_KEY];
    },
  };
}

async function flushPromises(turns = 12): Promise<void> {
  for (let index = 0; index < turns; index++) await Promise.resolve();
}

type NativeListenerHandle = { remove: () => Promise<void> };

class MockNativeListeners {
  readonly callbacks = new Map<string, AnyFn[]>();
  readonly registrations: string[] = [];
  readonly removed: string[] = [];
  private deferred: Array<() => void> = [];

  constructor(private deferRegistration = false) {}

  addListener = (name: string, callback: AnyFn): Promise<NativeListenerHandle> => {
    this.registrations.push(name);
    const callbacks = this.callbacks.get(name) || [];
    callbacks.push(callback);
    this.callbacks.set(name, callbacks);
    const handle = { remove: async () => { this.removed.push(name); } };
    if (!this.deferRegistration) return Promise.resolve(handle);
    return new Promise((resolve) => { this.deferred.push(() => resolve(handle)); });
  };

  emit(name: string, payload: unknown): void {
    for (const callback of this.callbacks.get(name) || []) callback(payload);
  }

  resolveNext(): void {
    const resolve = this.deferred.shift();
    assert.ok(resolve, "a deferred native listener is waiting");
    resolve();
  }

  pendingRegistrations(): number {
    return this.deferred.length;
  }
}

async function testNotificationRoutingAndLifecycle(): Promise<void> {
  const load = await compileModule("src/components/NotificationController.tsx", {
    react: reactMock,
    "../lib/store": storeMock,
    "../lib/notify": `${harnessAccessor}
      export const buildRetentionNotificationPlan = () => [];
      export const syncNotifications = (...args) => harness().syncNotifications(...args);
    `,
    "../lib/permissions": `${harnessAccessor}
      export const checkLocation = () => Promise.resolve("denied");
      export const getCurrentLocation = () => Promise.resolve(null);
    `,
    "../lib/tiers": `export const TIERS = {
      free: { limits: { activeEvents: 0, travelWarnings: false, weatherAlerts: false } },
      plus: { limits: { activeEvents: -1, travelWarnings: false, weatherAlerts: false } },
      pro: { limits: { activeEvents: -1, travelWarnings: false, weatherAlerts: false } },
    };`,
    "../lib/diagnostics": "export const computeWeek = () => ({});",
    "../lib/retention": "export const buildFirstWeekLoop = () => ({ actions: [] });",
    "@capacitor/local-notifications": `${harnessAccessor}
      export const LocalNotifications = {
        addListener: (...args) => harness().localListeners.addListener(...args),
        schedule: (payload) => harness().scheduleNotification(payload),
      };
    `,
    "@capacitor/app": `${harnessAccessor}
      export const App = { addListener: (...args) => harness().appListeners.addListener(...args) };
    `,
  });
  const env = installEnvironment();
  try {
    const hooks = new HookRuntime();
    const localListeners = new MockNativeListeners();
    const appListeners = new MockNativeListeners();
    const calls = {
      sync: [] as unknown[][],
      scheduled: [] as any[],
      retentionTouches: 0,
      marked: [] as string[],
      launched: [] as string[],
      added: [] as any[],
    };
    const store: any = {
      events: [], goals: {}, notifPrefs: { enabled: false, dailyCheckin: false }, language: "en",
      userProfile: {}, tier: "pro", investmentProfile: {}, persona: null, areas: [], checkIns: [],
      importJobs: [], onboardedAt: null, retention: { streakDates: [] }, lastOpenedAt: null,
      touchRetentionDay: () => { calls.retentionTouches += 1; },
      markRetentionAction: (id: string) => { calls.marked.push(id); },
      setRetentionLaunchAction: (id: string) => { calls.launched.push(id); },
      addEvent: (event: any) => { calls.added.push(event); },
    };
    harnessGlobals()[HARNESS_KEY] = {
      hooks,
      store,
      localListeners,
      appListeners,
      syncNotifications: async (...args: unknown[]) => { calls.sync.push(args); },
      scheduleNotification: async (payload: unknown) => { calls.scheduled.push(payload); },
    };
    const { default: NotificationController } = await load();
    hooks.render(NotificationController);
    await flushPromises();

    assert.deepEqual(localListeners.registrations, ["localNotificationActionPerformed"]);
    assert.deepEqual(appListeners.registrations, ["appStateChange", "pause", "resume"]);
    assert.equal(env.document.listenerCount("visibilitychange"), 1);

    const action = localListeners.callbacks.get("localNotificationActionPerformed")?.[0];
    assert.ok(action, "notification action listener registered");
    action({ notification: { extra: { kind: "preday", date: "2026-07-14" } } });
    action({ notification: { data: { extra: { kind: "weeklyRitual" } } } });
    action({ notification: { data: { kind: "checkin" } } });
    action({ notification: { extra: { kind: "sharing:proposal" } } });
    assert.deepEqual(env.window.events.slice(0, 4).map((event) => event.type), [
      "fasti-open-day", "fasti-open-weekly-review", "fasti-open-checkin", "fasti-open-people",
    ]);
    assert.deepEqual((env.window.events[0] as CustomEvent).detail, { date: "2026-07-14" });

    action({ actionId: "done", notification: { extra: { kind: "retention", actionId: "done-1" } } });
    assert.deepEqual(calls.marked, ["done-1"]);

    action({
      actionId: "snooze",
      notification: { title: "Study", body: "Read chapter", data: { extra: { kind: "retention", actionId: "later-1", intent: "studyBlock" } } },
    });
    await flushPromises();
    assert.equal(calls.scheduled.length, 1);
    const snoozed = calls.scheduled[0].notifications[0];
    assert.equal(snoozed.schedule.at.getTime(), FIXED_NOW + 90 * 60 * 1000);
    assert.equal(snoozed.actionTypeId, "fasti-retention-apply");
    assert.equal(snoozed.extra.fastiSnoozed, true);

    action({ actionId: "apply", notification: { extra: { kind: "retention", actionId: "apply-1", target: { event: { id: "event-1" } } } } });
    assert.deepEqual(calls.added, [{ id: "event-1" }]);
    assert.deepEqual(calls.marked, ["done-1", "apply-1"]);

    store.tier = "free";
    action({ actionId: "apply", notification: { extra: { kind: "retention", actionId: "paywall-1", target: { event: { id: "event-2" } } } } });
    assert.deepEqual(calls.added, [{ id: "event-1" }], "tier limit suppresses an over-limit apply");
    assert.deepEqual(calls.launched, ["paywall-1"]);
    assert.equal(env.window.events.at(-1)?.type, "fasti-retention-action");

    env.clock.advance(799);
    assert.equal(calls.sync.length, 0, "mount sync respects its quiet window");
    store.events = [{ id: "changed" }];
    hooks.render(NotificationController);
    env.clock.advance(799);
    assert.equal(calls.sync.length, 0, "rerender resets the notification debounce");
    env.clock.advance(1);
    await flushPromises();
    assert.equal(calls.sync.length, 1, "settled notification changes sync once");

    appListeners.emit("resume", undefined);
    await flushPromises();
    assert.equal(calls.sync.length, 2, "native resume triggers an immediate refresh");
    env.document.emit("visibilitychange");
    await flushPromises();
    assert.equal(calls.sync.length, 3, "web visibility lifecycle triggers a refresh");

    store.eventCombinations = [{ id: "notification-group", members: [{ eventId: "changed" }, { eventId: "another-source" }] }];
    hooks.render(NotificationController);
    env.clock.advance(800);
    await flushPromises();
    assert.equal(calls.sync.length, 4, "changing only combinations refreshes notification scheduling");
    assert.equal((calls.sync[3][0] as any[])[0].combinationMemberships[0].groupId, "notification-group", "scheduler receives combined-view metadata");

    hooks.unmount();
    await flushPromises();
    assert.equal(env.document.listenerCount("visibilitychange"), 0);
    assert.deepEqual(localListeners.removed, ["localNotificationActionPerformed"]);
    assert.deepEqual(appListeners.removed.sort(), ["appStateChange", "pause", "resume"].sort());
    assert.equal(env.clock.pendingCount(), 0, "notification unmount clears pending timers");
  } finally {
    env.restore();
  }
}

async function testLateNotificationListenerCleanup(): Promise<void> {
  const load = await compileModule("src/components/NotificationController.tsx", {
    react: reactMock,
    "../lib/store": storeMock,
    "../lib/notify": "export const buildRetentionNotificationPlan = () => []; export const syncNotifications = async () => {};",
    "../lib/permissions": "export const checkLocation = async () => 'denied'; export const getCurrentLocation = async () => null;",
    "../lib/tiers": "export const TIERS = { pro: { limits: { activeEvents: -1, travelWarnings: false, weatherAlerts: false } } };",
    "../lib/diagnostics": "export const computeWeek = () => ({});",
    "../lib/retention": "export const buildFirstWeekLoop = () => ({ actions: [] });",
    "@capacitor/local-notifications": `${harnessAccessor} export const LocalNotifications = { addListener: (...args) => harness().localListeners.addListener(...args), schedule: async () => {} };`,
    "@capacitor/app": `${harnessAccessor} export const App = { addListener: (...args) => harness().appListeners.addListener(...args) };`,
  });
  const env = installEnvironment();
  try {
    const hooks = new HookRuntime();
    const localListeners = new MockNativeListeners(true);
    const appListeners = new MockNativeListeners(true);
    harnessGlobals()[HARNESS_KEY] = {
      hooks,
      localListeners,
      appListeners,
      store: {
        events: [], goals: {}, notifPrefs: { enabled: false }, language: "en", userProfile: {}, tier: "pro",
        investmentProfile: {}, persona: null, areas: [], checkIns: [], importJobs: [], retention: {},
        touchRetentionDay: () => {}, markRetentionAction: () => {}, setRetentionLaunchAction: () => {},
      },
    };
    const { default: NotificationController } = await load();
    hooks.render(NotificationController);
    await flushPromises();
    assert.equal(localListeners.pendingRegistrations(), 1);
    assert.equal(appListeners.pendingRegistrations(), 1);
    hooks.unmount();

    localListeners.resolveNext();
    appListeners.resolveNext();
    await flushPromises();
    assert.deepEqual(localListeners.removed, ["localNotificationActionPerformed"], "a late local listener self-removes after unmount");
    assert.equal(appListeners.pendingRegistrations(), 1, "lifecycle registration continues through the awaited listener sequence");
    appListeners.resolveNext();
    await flushPromises();
    appListeners.resolveNext();
    await flushPromises();
    assert.deepEqual(appListeners.removed.sort(), ["appStateChange", "pause", "resume"].sort(), "late lifecycle handles all self-remove");
  } finally {
    env.restore();
  }
}

async function testCalendarControllerLifecycle(): Promise<void> {
  const load = await compileModule("src/components/CalendarSyncController.tsx", {
    react: reactMock,
    "../lib/store": storeMock,
    "../lib/tiers": "export const TIERS = { pro: { limits: { calendarSync: true } }, free: { limits: { calendarSync: false } } };",
    "../lib/calendarSync": `${harnessAccessor}
      export const calendarSyncWorkSignature = () => harness().calendarSignature;
      export const runCalendarSync = (options) => harness().runCalendarSync(options);
    `,
    "../lib/deviceCalendar": `${harnessAccessor} export const calendarPlatformSupported = () => harness().calendarSupported;`,
    "../lib/syncDebug": `${harnessAccessor} export const syncLog = (value) => harness().syncLogs.push(value);`,
    "@capacitor/app": `${harnessAccessor} export const App = { addListener: (...args) => harness().appListeners.addListener(...args) };`,
  });
  const env = installEnvironment();
  try {
    const hooks = new HookRuntime();
    const appListeners = new MockNativeListeners();
    const syncCalls: any[] = [];
    const state = { calendarSync: { enabled: true, auto: true }, tier: "pro", events: [] };
    const harness = {
      hooks, store: state, appListeners, calendarSupported: true, calendarSignature: "sig-1", syncLogs: [] as string[],
      runCalendarSync: async (options?: unknown) => { syncCalls.push(options); },
    };
    harnessGlobals()[HARNESS_KEY] = harness;
    const { default: CalendarSyncController } = await load();
    hooks.render(CalendarSyncController);
    await flushPromises();
    assert.deepEqual(appListeners.registrations, ["appStateChange"]);
    assert.equal(env.document.listenerCount("visibilitychange"), 1);

    env.clock.advance(6_499);
    assert.equal(syncCalls.length, 0);
    env.clock.advance(1);
    await flushPromises();
    assert.deepEqual(syncCalls, [undefined], "mount performs one quiet calendar sync");

    harness.calendarSignature = "sig-2";
    hooks.render(CalendarSyncController);
    assert.deepEqual(harness.syncLogs, ["ctl.userEventsChanged"]);
    env.clock.advance(899);
    assert.equal(syncCalls.length, 1);
    env.document.visibilityState = "hidden";
    env.document.emit("visibilitychange");
    await flushPromises();
    assert.deepEqual(syncCalls.at(-1), { force: true, reason: "user-edit" }, "backgrounding flushes a pending user edit");
    env.clock.advance(1);
    assert.equal(syncCalls.length, 2, "the flushed debounce cannot fire twice");

    env.document.visibilityState = "visible";
    env.document.emit("visibilitychange");
    appListeners.emit("appStateChange", { isActive: true });
    env.document.emit("visibilitychange");
    env.clock.advance(6_499);
    assert.equal(syncCalls.length, 2, "foreground signals share one debounce window");
    env.clock.advance(1);
    await flushPromises();
    assert.equal(syncCalls.length, 3, "coalesced resume performs one pull");

    harness.calendarSignature = "sig-3";
    hooks.render(CalendarSyncController);
    appListeners.emit("appStateChange", { isActive: false });
    await flushPromises();
    assert.deepEqual(syncCalls.at(-1), { force: true, reason: "user-edit" }, "native background also flushes pending work");

    harness.calendarSignature = "sig-4";
    hooks.render(CalendarSyncController);
    env.document.visibilityState = "visible";
    env.document.emit("visibilitychange");
    assert.ok(env.clock.pendingCount() >= 2, "user and foreground timers are pending before cleanup");
    hooks.unmount();
    await flushPromises();
    assert.equal(env.clock.pendingCount(), 0);
    assert.equal(env.document.listenerCount("visibilitychange"), 0);
    assert.deepEqual(appListeners.removed, ["appStateChange"]);
  } finally {
    env.restore();
  }
}

async function testLateCalendarListenerCleanup(): Promise<void> {
  const load = await compileModule("src/components/CalendarSyncController.tsx", {
    react: reactMock,
    "../lib/store": storeMock,
    "../lib/tiers": "export const TIERS = { pro: { limits: { calendarSync: true } } };",
    "../lib/calendarSync": "export const calendarSyncWorkSignature = () => 'sig'; export const runCalendarSync = async () => {};",
    "../lib/deviceCalendar": "export const calendarPlatformSupported = () => true;",
    "../lib/syncDebug": "export const syncLog = () => {};",
    "@capacitor/app": `${harnessAccessor} export const App = { addListener: (...args) => harness().appListeners.addListener(...args) };`,
  });
  const env = installEnvironment();
  try {
    const hooks = new HookRuntime();
    const appListeners = new MockNativeListeners(true);
    harnessGlobals()[HARNESS_KEY] = {
      hooks, appListeners, store: { calendarSync: { enabled: true, auto: true }, tier: "pro", events: [] },
    };
    const { default: CalendarSyncController } = await load();
    hooks.render(CalendarSyncController);
    await flushPromises();
    hooks.unmount();
    appListeners.resolveNext();
    await flushPromises();
    assert.deepEqual(appListeners.removed, ["appStateChange"], "a calendar listener resolving after unmount removes itself");
    assert.equal(env.clock.pendingCount(), 0);
    assert.equal(env.document.listenerCount("visibilitychange"), 0);
  } finally {
    env.restore();
  }
}

async function testCalendarPermissionDenied(): Promise<void> {
  const load = await compileModule("src/lib/deviceCalendar.ts", {
    "@capacitor/core": `${harnessAccessor}
      export const Capacitor = {
        isNativePlatform: () => true,
        isPluginAvailable: () => true,
        getPlatform: () => harness().platform,
      };
    `,
    "@ebarooni/capacitor-calendar": `${harnessAccessor} export const CapacitorCalendar = harness().calendarPlugin;`,
  });
  const env = installEnvironment();
  try {
    const calls: string[] = [];
    harnessGlobals()[HARNESS_KEY] = {
      platform: "ios",
      calendarPlugin: {
        requestFullCalendarAccess: async () => { calls.push("requestFullCalendarAccess"); return { result: "denied" }; },
        requestPermission: async ({ scope }: { scope: string }) => { calls.push(`requestPermission:${scope}`); return { result: { [scope]: "denied" } }; },
        checkAllPermissions: async () => { calls.push("checkAllPermissions"); return { result: "denied" }; },
        checkPermission: async ({ scope }: { scope: string }) => { calls.push(`checkPermission:${scope}`); return { result: { [scope]: "denied" } }; },
      },
    };
    const { requestCalendarAccess, hasCalendarAccess } = await load();
    assert.equal(await requestCalendarAccess(), false, "iOS denial never enables calendar sync");
    assert.deepEqual(calls.slice(0, 2), ["requestFullCalendarAccess", "requestPermission:readCalendar"]);
    assert.equal(await hasCalendarAccess(), false, "a denied read/write check remains denied");
    assert.ok(calls.includes("checkPermission:readCalendar") && calls.includes("checkPermission:writeCalendar"));
  } finally {
    env.restore();
  }
}

async function testSharingMuteSuppression(): Promise<void> {
  const load = await compileModule("src/components/SharingNotifyController.tsx", {
    react: reactMock,
    "firebase/firestore": "export const doc = () => ({}); export const onSnapshot = () => () => {};",
    "../lib/store": storeMock,
    "../lib/chat": `${harnessAccessor}
      export const fetchChatThreads = async () => harness().threads;
      export const fetchChatMessages = async () => ({ messages: [harness().message] });
      export const getActiveChatId = () => harness().activeChatId;
    `,
    "../lib/cloudSync": `${harnessAccessor} export const watchCloudUser = (callback) => harness().watchCloudUser(callback);`,
    "../lib/firebase": "export const db = null; export const authenticatedFirestoreSubscription = () => () => {};",
    "../lib/peopleHub": `${harnessAccessor}
      export const fetchPeopleHubData = async () => harness().hub;
      export const cachedPeopleHubData = () => harness().hub;
      export const refreshPeopleHubDataInBackground = () => {};
      export const acknowledgeShareActivity = async (shares) => { harness().acknowledgedShares = shares; };
    `,
    "../lib/notify": `${harnessAccessor}
      export const buildChatActivityNotification = () => ({ title: "Study Crew", body: "New message" });
      export const sendSharingNotification = (...args) => harness().sent.push(args);
    `,
    "../lib/shareOfferDedupe": "export const dedupePendingShareOffers = (offers) => offers;",
    "../lib/peopleActivity": `
      export const PEOPLE_ACTIVITY_REFRESH_EVENT = 'fasti:people-activity-refresh';
      export const requestPeopleActivityRefresh = () => {};
      // Same semantics as src/lib/peopleActivity.ts — kept in sync here rather than mocked
      // away, since the harness's hub.shares.received can carry real-shaped grants.
      export const legacyReceivedSharesNeedingBaseline = (shares) => shares.filter((grant) =>
        grant.status === "active" && grant.offerStatus === "accepted" && grant.seenRev == null);
      export const unseenReceivedShareUpdates = (shares) => shares.filter((grant) =>
        grant.status === "active" && grant.offerStatus === "accepted" && grant.seenRev != null && grant.rev > grant.seenRev);
      export const effectiveChatUnread = (thread) => Math.max(0, Math.trunc(thread.unread || 0));
    `,
    "../lib/useT": `${harnessAccessor} export const useT = () => harness().translate;`,
  });
  const env = installEnvironment();
  try {
    const hooks = new HookRuntime();
    const sent: unknown[][] = [];
    const activityCounts: number[] = [];
    let watchRemoved = 0;
    const store: any = {
      notifPrefs: { enabled: true, chatNotifications: true }, mutedChatIds: ["chat-muted"],
      setPeopleActivityCount: (count: number) => { activityCounts.push(count); },
      resetHubNotificationReadState: () => {},
    };
    const harness: any = {
      hooks, store, sent, activityCounts, activeChatId: null, translate: (key: string) => key,
      threads: [{ chatId: "chat-muted", lastMessageAt: "2026-07-13T16:00:00.000Z", unread: 1 }],
      message: { senderUid: "other", type: "text", text: "Hello" },
      hub: { connections: [], shares: { received: [] } },
      watchCloudUser: (callback: AnyFn) => { callback({ uid: "u-test" }); return () => { watchRemoved += 1; }; },
    };
    harnessGlobals()[HARNESS_KEY] = harness;
    const { default: SharingNotifyController } = await load();
    hooks.render(SharingNotifyController, { sharingEnabled: true });
    await flushPromises(20);
    assert.equal(sent.length, 0, "the initial watermark seed never emits a banner");
    assert.equal(activityCounts.at(-1), 1, "the unread chat creates a People badge update after an anonymous state is cleared");
    assert.equal(activityCounts.filter((count) => count === 1).length, 1, "the unread chat does not duplicate its People badge update");

    env.document.emit("visibilitychange");
    await flushPromises(20);
    assert.equal(activityCounts.at(-1), 1, "an unchanged inbox snapshot preserves the People badge");
    assert.equal(activityCounts.filter((count) => count === 1).length, 1, "an unchanged inbox snapshot does not duplicate the People badge");

    harness.threads = [{ ...harness.threads[0], lastMessageAt: "2026-07-13T16:01:00.000Z" }];
    env.document.emit("visibilitychange");
    await flushPromises(20);
    assert.equal(sent.length, 0, "a muted chat suppresses local notification delivery");
    assert.equal(activityCounts.at(-1), 1, "muting leaves the unread activity badge intact");

    store.mutedChatIds = [];
    harness.threads = [{ ...harness.threads[0], lastMessageAt: "2026-07-13T16:02:00.000Z" }];
    env.document.emit("visibilitychange");
    await flushPromises(20);
    assert.deepEqual(sent, [["chat", "Study Crew", "New message", "chat-muted:2026-07-13T16:02:00.000Z", "chat-muted"]],
      "an unmuted notification carries its chat ID for routing and per-chat cancellation");

    harness.threads = [{ ...harness.threads[0], unread: 0 }];
    env.window.emit("fasti:people-activity-refresh");
    await flushPromises(20);
    assert.equal(activityCounts.at(-1), 0, "reading the chat clears the People badge immediately");

    hooks.unmount();
    assert.equal(env.document.listenerCount("visibilitychange"), 0);
    assert.equal(env.clock.pendingCount(), 0, "sharing poll interval is cleared on unmount");
    assert.equal(watchRemoved, 1, "cloud-user listener is cleaned up");
  } finally {
    env.restore();
  }
}

async function testCalendarBridgeDescriptions(): Promise<void> {
  for (const platform of ["ios", "android"]) {
    const load = await compileModule("src/lib/deviceCalendar.ts", {
      "@capacitor/core": `${harnessAccessor} export const Capacitor = { isNativePlatform: () => true, isPluginAvailable: () => true, getPlatform: () => harness().platform };`,
      "@ebarooni/capacitor-calendar": `${harnessAccessor} export const CapacitorCalendar = harness().calendarPlugin;`,
    });
    const env = installEnvironment();
    try {
      const modifications: Record<string, unknown>[] = [];
      const creations: Record<string, unknown>[] = [];
      const start = FIXED_NOW;
      harnessGlobals()[HARNESS_KEY] = { platform, calendarPlugin: {
        listEventsInRange: async () => ({ result: [
          { id: "empty", title: "Cleared fields", startDate: start, endDate: start + 3600000, location: "", description: "" },
          { id: "absent", title: "Unavailable fields", startDate: start, endDate: start + 3600000 },
          { id: "null", title: "Native cleared fields", startDate: start, endDate: start + 3600000, location: null, description: null },
          { id: "inclusive", title: "Two-day native range", startDate: new Date(2026, 6, 13).valueOf(), endDate: new Date(2026, 6, 14, 23, 59, 59).valueOf(), isAllDay: true },
          { id: "exclusive", title: "Two-day exclusive range", startDate: new Date(2026, 6, 13).valueOf(), endDate: new Date(2026, 6, 15).valueOf(), isAllDay: true },
        ] }),
        createEvent: async (input: Record<string, unknown>) => { creations.push(input); return { id: "created" }; },
        modifyEvent: async (input: Record<string, unknown>) => { modifications.push(input); },
        commit: async () => {},
      } };
      const calendar = await load();
      const events = await calendar.listDeviceEvents(start - 1, start + 7200000);
      assert.equal(events[0].notes, "", `${platform}: preserve an explicit clear`);
      assert.equal(events[0].location, "");
      assert.equal(events[1].notes, undefined, `${platform}: missing is not cleared`);
      assert.equal(events[1].location, undefined);
      assert.equal(events[2].notes, "", `${platform}: native null is an authoritative empty field`);
      assert.equal(events[2].location, "");
      for (const nativeId of ["inclusive", "exclusive"]) {
        const spans = events.filter((e: { nativeId: string }) => e.nativeId === nativeId);
        assert.equal(spans.length, 1, "one native range must not become competing per-day mirrors");
        assert.equal(spans[0].date, "2026-07-13");
        assert.equal(spans[0].endDate, "2026-07-14");
      }
      assert.equal(await calendar.modifyDeviceEvent("empty", { title: "Cleared", startMs: start, endMs: start + 3600000, location: "", notes: "", calendarId: "existing-calendar" }), true);
      assert.equal(modifications[0].location, "", `${platform}: clearing a location must reach the native bridge`);
      assert.equal(modifications[0].description, "", `${platform}: clearing notes must reach the native bridge`);
      const allDayInput = { title: "All day", startMs: start, endMs: start + 86400000, allDay: true, calendarId: "existing-calendar" };
      await calendar.createDeviceEvent(allDayInput);
      await calendar.modifyDeviceEvent("all-day", allDayInput);
      const expectedEnd = allDayInput.endMs - (platform === "ios" ? 1000 : 0);
      assert.equal(creations[0].endDate, expectedEnd, `${platform}: native all-day create boundary`);
      assert.equal(modifications[1].endDate, expectedEnd, `${platform}: native all-day update boundary`);
      assert.equal(env.clock.pendingCount(), 0, `${platform}: successful calls must release their timeout timers`);
    } finally { env.restore(); }
  }
}

async function testPushTokenContracts(): Promise<void> {
  const load = await compileModule("src/lib/pushNotify.ts", {
    "@capacitor/core": `${harnessAccessor}
      export const Capacitor = { isNativePlatform: () => true, getPlatform: () => harness().platform };
      export const registerPlugin = () => ({ getFcmToken: async () => ({ token: harness().nativeFcmToken }) });
    `,
    "@capacitor/push-notifications": `${harnessAccessor} export const PushNotifications = harness().pushPlugin;`,
    "./peopleHub": `${harnessAccessor} export const peopleHubApi = (...args) => harness().peopleHubApi(...args);`,
    "./notify": "export const buildChatActivityNotification = () => null;",
  });
  const env = installEnvironment();
  try {
    const listeners = new MockNativeListeners();
    const requests: Array<{ path: string; options: any }> = [];
    let registerCalls = 0;
    harnessGlobals()[HARNESS_KEY] = {
      pushPlugin: {
        checkPermissions: async () => ({ receive: "granted" }),
        requestPermissions: async () => ({ receive: "granted" }),
        addListener: listeners.addListener,
        register: async () => { registerCalls += 1; },
      },
      platform: "ios",
      nativeFcmToken: "native-fcm-token",
      peopleHubApi: async (requestPath: string, options: any) => { requests.push({ path: requestPath, options }); return {}; },
    };
    const { registerForPushNotifications, syncPushNotificationPreferences, unregisterPushNotifications } = await load();
    await registerForPushNotifications();
    await registerForPushNotifications();
    assert.equal(registerCalls, 2, "repeat registration asks the OS for a token again");
    assert.deepEqual(listeners.registrations, ["registration", "registrationError", "pushNotificationActionPerformed"], "push listeners attach once");

    harnessGlobals()[HARNESS_KEY].platform = "android";
    listeners.emit("registration", { value: "device-token-1" });
    await flushPromises();
    assert.ok(requests.some((request) => request.path === "/api/push/register" && JSON.parse(request.options.body).token === "device-token-1"), "the Capacitor registration token is registered");
    assert.ok(requests.some((request) => request.path === "/api/push/register" && JSON.parse(request.options.body).token === "native-fcm-token"), "the iOS FCM bridge token is registered");

    await syncPushNotificationPreferences({ mutedChatIds: ["chat-a", " chat-a ", "", "chat-b"] });
    const preferences = JSON.parse(requests.at(-1)!.options.body);
    assert.deepEqual(preferences.mutedChatIds, ["chat-a", "chat-b"], "muted chat ids are normalized before registration sync");

    await unregisterPushNotifications();
    assert.deepEqual(JSON.parse(requests.at(-1)!.options.body), { token: "device-token-1" });
    assert.equal(requests.at(-1)!.path, "/api/push/unregister");

    await syncPushNotificationPreferences({ notificationsEnabled: false });
    assert.equal(requests.at(-1)!.path, "/api/push/unregister", "disabling notifications removes the server token");

    listeners.emit("pushNotificationActionPerformed", { notification: { data: { kind: "sharing:message" } } });
    assert.equal(env.window.events.at(-1)?.type, "fasti-open-people", "remote sharing action routes to People");
  } finally {
    env.restore();
  }
}

async function testSignOutRemovesTokenBeforeAuth(): Promise<void> {
  const inert = "export const noop = () => {};";
  const load = await compileModule("src/lib/cloudSync.ts", {
    "@capacitor/core": "export const Capacitor = { isNativePlatform: () => false };",
    "firebase/auth": `${harnessAccessor}
      export class GoogleAuthProvider {}
      export class OAuthProvider { constructor() {} addScope() {} setCustomParameters() {} }
      export const getRedirectResult = async () => null;
      export const onAuthStateChanged = () => () => {};
      export const reauthenticateWithCredential = async () => ({});
      export const reauthenticateWithPopup = async () => ({});
      export const signInWithCredential = async () => ({ user: {} });
      export const signInWithPopup = async () => ({ user: {} });
      export const signInWithRedirect = async () => {};
      export const signOut = async () => { harness().events.push("auth-sign-out"); };
    `,
    "firebase/firestore": `
      export const deleteDoc = async () => {};
      export const doc = () => ({});
      export const getDoc = async () => ({ exists: () => false });
      export const onSnapshot = () => () => {};
      export const runTransaction = async () => {};
      export const serverTimestamp = () => ({});
      export const setDoc = async () => {};
    `,
    "./firebase": "export const auth = { currentUser: { uid: 'user-1' } }; export const db = null; export const firebaseReady = true;",
    "./store": `${harnessAccessor}
      export const TODAY_CARDS_VERSION = 5;
      export const migrateTodayCards = (ids) => ids || ["upnext", "launch"];
      export const normalizeInvestmentProfile = (value) => value || {};
      export const normalizeSharedEventLocalOverrides = (value) => value || {};
      export const migrateBottomTabs = (ids, opts) => (opts && opts.forcedResetApplied
        ? (ids || [])
        : ["home", "calendar", "courses", "people", "assistant"]);
      export const useStore = { getState: () => ({
        applyStoreEntitlement: () => harness().events.push("entitlement-reset"),
        reconcileBilling: () => harness().events.push("billing-reconciled"),
      }) };
    `,
    "./date": "export const expandEvents = () => [];",
    "./eventSanitize": "export const repairEventCollection = (events) => ({ events }); export const sanitizeStoredEvent = (event) => event;",
    "./eventIdentity": "export const isDuplicateLikeEvent = () => false; export const normalizeEventTitleForMatch = (title) => title.trim().toLowerCase();",
    "./retention": "export const conflictDismissalKeysForKey = (key) => [key];",
    "./sharedEventIdentity": "export const isReceivedSharedProjection = () => false;",
    "./syncDebug": inert.replace("noop", "syncLog"),
    "./syncCoordinator": "export const runSyncTransaction = async (_name, run) => run();",
    "./importPayloadStore": "export const clearImportPayloads = () => {};",
    "./reminderGroups": "export const sanitizeReminderImportEvents = (events) => events;",
    "./pushNotify": `${harnessAccessor} export const unregisterPushNotifications = () => harness().unregisterPushNotifications();`,
    "./billing": `${harnessAccessor} export const revenueCatLogOut = async () => { harness().events.push("billing-log-out"); return null; };`,
    "./peopleHub": "export const peopleHubApi = async () => ({});",
    "./shareSync": "export const pingReproject = async () => {};",
    "@capacitor-firebase/authentication": "export const FirebaseAuthentication = { signOut: async () => {} };",
  });
  const env = installEnvironment();
  try {
    let releaseUnregister: (() => void) | null = null;
    const events: string[] = [];
    harnessGlobals()[HARNESS_KEY] = {
      events,
      unregisterPushNotifications: () => new Promise<void>((resolve) => {
        events.push("push-unregister-start");
        releaseUnregister = () => { events.push("push-unregister-finish"); resolve(); };
      }),
    };
    const { signOutCloud } = await load();
    const signingOut = signOutCloud();
    await flushPromises();
    assert.deepEqual(events, ["push-unregister-start"], "auth sign-out waits for push token removal");
    assert.ok(releaseUnregister);
    releaseUnregister!();
    await signingOut;
    assert.ok(events.indexOf("push-unregister-finish") < events.indexOf("auth-sign-out"), "token removal finishes while the ID token is live");
    assert.deepEqual(events.slice(-3), ["billing-log-out", "entitlement-reset", "billing-reconciled"]);
  } finally {
    env.restore();
  }
}

async function testCalendarEngineOrchestration(): Promise<void> {
  const env = installEnvironment();
  const globals = harnessGlobals();
  try {
    const [{ useStore }, calendarSync, dayjsModule] = await Promise.all([
      import(pathToFileURL(path.join(ROOT, "src/lib/store.ts")).href),
      import(pathToFileURL(path.join(ROOT, "src/lib/calendarSync.ts")).href),
      import("dayjs"),
    ]);
    const dayjs = dayjsModule.default;
    const date = dayjs().add(2, "day").format("YYYY-MM-DD");
    const nextWeek = dayjs(date).add(7, "day").format("YYYY-MM-DD");
    const deviceEvents: any[] = [];
    const calls = { created: 0, modified: 0, deleted: 0 };
    let sequence = 1;
    calendarSync.__setCalendarSyncDeviceForTests({
      calendarPlatformSupported: () => true,
      hasCalendarAccess: async () => true,
      requestCalendarAccess: async () => true,
      listDeviceEvents: async () => deviceEvents.map((event) => ({ ...event })),
      createDeviceEvent: async (input: any) => {
        calls.created += 1;
        const nativeId = `native-${sequence++}`;
        const start = dayjs(input.startMs);
        const end = dayjs(input.endMs);
        deviceEvents.push({
          nativeId, title: input.title, date: start.format("YYYY-MM-DD"), start: start.format("HH:mm"),
          end: end.format("HH:mm"), allDay: !!input.allDay, location: input.location, notes: input.notes,
          modifiedAt: env.clock.now,
        });
        return nativeId;
      },
      modifyDeviceEvent: async (nativeId: string, input: any) => {
        calls.modified += 1;
        const target = deviceEvents.find((event) => event.nativeId === nativeId);
        if (!target) return false;
        Object.assign(target, {
          title: input.title,
          date: dayjs(input.startMs).format("YYYY-MM-DD"),
          start: dayjs(input.startMs).format("HH:mm"),
          end: dayjs(input.endMs).format("HH:mm"),
          modifiedAt: env.clock.now,
        });
        return true;
      },
      deleteDeviceEvent: async (nativeId: string) => {
        calls.deleted += 1;
        const index = deviceEvents.findIndex((event) => event.nativeId === nativeId);
        if (index < 0) return false;
        deviceEvents.splice(index, 1);
        return true;
      },
      commitCalendarChanges: async () => {},
    });
    useStore.setState({
      events: [{ id: "local-1", title: "Physics Lab", category: "school", date, start: "10:00", end: "11:00" }],
      links: [], pendingCalMatches: [], dismissedMatchKeys: [], tier: "pro",
      calendarSync: { enabled: true, auto: true, lastSync: null },
    });

    await calendarSync.runCalendarSync({ force: true, reason: "manual" });
    assert.equal(calls.created, 1, "local create is pushed once");
    assert.equal(deviceEvents.length, 1);
    await calendarSync.runCalendarSync({ force: true, reason: "manual" });
    assert.equal(calls.created, 1, "repeat sync does not duplicate a linked event");

    env.clock.advance(1_000);
    useStore.getState().updateEvent("local-1", { title: "Physics Lab moved" });
    await calendarSync.runCalendarSync({ force: true, reason: "user-edit" });
    assert.equal(calls.modified, 1, "an app edit modifies its device event in place");
    assert.equal(deviceEvents[0].title, "Physics Lab moved");

    env.clock.advance(1_000);
    Object.assign(deviceEvents[0], { title: "Calendar wins", modifiedAt: env.clock.now + 1_000 });
    await calendarSync.runCalendarSync({ force: true, reason: "manual" });
    assert.equal(useStore.getState().events.find((event: any) => event.id === "local-1")?.title, "Calendar wins", "a newer device edit flows back into the app");

    useStore.getState().deleteEvent("local-1");
    await calendarSync.runCalendarSync({ force: true, reason: "user-edit" });
    assert.equal(calls.deleted, 1, "an app delete removes the linked device event");
    assert.equal(deviceEvents.length, 0);

    useStore.setState({
      events: [{
        id: "series-1", title: "Weekly seminar", category: "school", date, start: "09:00", end: "10:00",
        recurrence: "weekly", recurrenceEnd: nextWeek,
      }],
      links: [], pendingCalMatches: [], dismissedMatchKeys: [], tier: "pro",
      calendarSync: { enabled: true, auto: true, lastSync: null },
    });
    const beforeSeriesCreates = calls.created;
    await calendarSync.runCalendarSync({ force: true, reason: "manual" });
    assert.equal(calls.created - beforeSeriesCreates, 2, "a bounded recurring series writes each occurrence once");
    await calendarSync.runCalendarSync({ force: true, reason: "manual" });
    assert.equal(calls.created - beforeSeriesCreates, 2, "recurring occurrence links prevent duplicates on resync");
  } finally {
    try {
      const calendarSync = await import(pathToFileURL(path.join(ROOT, "src/lib/calendarSync.ts")).href);
      calendarSync.__setCalendarSyncDeviceForTests();
    } catch { /* best-effort test cleanup */ }
    delete globals[HARNESS_KEY];
    env.restore();
  }
}

const cases: Array<[string, () => Promise<void>]> = [
  ["notification action routing and lifecycle", testNotificationRoutingAndLifecycle],
  ["late notification listener cleanup", testLateNotificationListenerCleanup],
  ["calendar controller lifecycle", testCalendarControllerLifecycle],
  ["late calendar listener cleanup", testLateCalendarListenerCleanup],
  ["calendar permission denial", testCalendarPermissionDenied],
  ["calendar bridge descriptions and timeout cleanup", testCalendarBridgeDescriptions],
  ["sharing mute suppression", testSharingMuteSuppression],
  ["push token contracts", testPushTokenContracts],
  ["sign-out token removal ordering", testSignOutRemovesTokenBeforeAuth],
  ["calendar engine orchestration", testCalendarEngineOrchestration],
];

for (const [name, run] of cases) {
  await run();
  console.log(`ok - ${name}`);
}

console.log(`native controller self-test passed (${cases.length} cases)`);
