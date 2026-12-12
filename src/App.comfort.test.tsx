// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "./App";
import { EMPTY_RUNTIME_STATE } from "./lib/activity";
import { DEFAULT_WIDGET_PREFERENCES } from "./lib/preferences";
import type { ClaudeQuota, CockpitMode, ComfortFeedbackRecord, ProviderSnapshot, ResetForecast, ResetWatch, RuntimeState, WidgetPreferences } from "./types";
import { fetchCodexResetForecast, fetchWebsiteResetProbability, setWidgetExpanded, syncCompactWidgetSize, openControlCenterWindow, openExternalUrl, closeControlCenterWindow, listenDesktopEvents, updatePreferences } from "./lib/bridge";
import type { TokeiUsage } from "./lib/tokeiUsage";
import { savePersonPlan, planDateKey } from "./lib/personPlanSync";
import { checkForAppUpdate, discardAppUpdate, downloadAppUpdate, installAppUpdate, type AppUpdateInfo } from "./lib/appUpdate";
import { copy } from "./lib/i18n";

vi.mock("./lib/personPlanSync", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lib/personPlanSync")>(),
  getPersonPlan: vi.fn(async () => ({})),
  savePersonPlan: vi.fn(async () => undefined),
}));

const LOCAL_DATE = "2026-09-08";

const mocks = vi.hoisted(() => ({
  initialRuntime: null as RuntimeState | null,
  comfortUsage: null as TokeiUsage | null,
  refreshComfortUsage: vi.fn<() => Promise<TokeiUsage>>(),
  fetchClaudeQuota: vi.fn<(manual: boolean) => Promise<ClaudeQuota>>(),
  fetchSnapshots: vi.fn(),
  getPreferences: vi.fn(),
  getRuntimeState: vi.fn(),
  updateRuntimeState: vi.fn(),
  sendDesktopNotification: vi.fn(),
  recordSnapshotActivity: vi.fn(),
  getSyncedComfortFeedback: vi.fn(),
  promptTarget: null as { localDate: string; isCatchUp: boolean } | null,
}));

vi.mock("./lib/usageSyncBridge", () => ({
  getSyncedComfortFeedback: () => mocks.getSyncedComfortFeedback(),
}));

vi.mock("./components/QuotaCard", () => ({
  capsuleLogicalWidth: () => 100,
  QuotaIsland: ({ onActivate }: { onActivate: () => void }) => <button onClick={onActivate}>expand</button>,
  QuotaOrb: ({ onActivate }: { onActivate: () => void }) => <button onClick={onActivate}>expand</button>,
  QuotaCard: ({ onHover, onControlOpen, onOpenResetForecast, onRefresh, controlCenter, resetForecast, resetWatch, resetRiskSource, dailyRecommendation, onResetRiskChange, comfortPrompt, onKeepComfortCurve, onCockpitModeChange, onDiagnostics, updateOpen, diagnosticsOpen }: { onHover: (value: boolean) => void; onControlOpen: () => void; onOpenResetForecast: (url: string) => void; onRefresh: () => void; controlCenter: React.ReactNode; resetForecast: ResetForecast | null; resetWatch: ResetWatch | null; resetRiskSource: string; dailyRecommendation: { resetRiskPercent: number; targetPercent: number } | null; onResetRiskChange: (value: number | null) => void; comfortPrompt: { localDate: string } | null; onKeepComfortCurve?: () => void; onCockpitModeChange: (mode: CockpitMode) => void; onDiagnostics: () => void; updateOpen: boolean; diagnosticsOpen: boolean }) => <div>
    <button onClick={() => { onHover(false); onControlOpen(); }}>leave then open control</button>
    <button onClick={() => onOpenResetForecast("https://codex-resets.com/")}>open reset watch</button>
    <button onClick={() => onHover(false)}>leave widget</button>
    <button onClick={() => onCockpitModeChange("codex")}>switch to Codex</button>
    <button onClick={() => onCockpitModeChange("claude")}>switch to Claude</button>
    <button onClick={() => onCockpitModeChange("gemini")}>switch to Gemini</button>
    <button onClick={() => onCockpitModeChange("ai")}>switch to AI</button>
    <button onClick={onDiagnostics}>open diagnostics</button>
    <output data-testid="panel-state">{updateOpen ? "update" : diagnosticsOpen ? "diagnostics" : "none"}</output>
    <output data-testid="pending-comfort">{comfortPrompt?.localDate ?? "none"}</output>
    {onKeepComfortCurve && <button onClick={onKeepComfortCurve}>keep comfort curve</button>}
    <button onClick={onRefresh}>quota refresh</button>
    <output data-testid="reset-sources">{JSON.stringify({ model: resetForecast?.tomorrowRiskPercent, website: resetWatch?.resetChancePercent, signalKind: resetWatch?.signalKind, planning: dailyRecommendation?.resetRiskPercent, source: resetRiskSource, target: dailyRecommendation?.targetPercent })}</output>
    <button onClick={() => onResetRiskChange(70)}>manual risk</button>
    <button onClick={() => onResetRiskChange(null)}>website risk</button>
    {controlCenter}
  </div>,
}));

vi.mock("./components/ControlCenter", () => ({
  ControlCenter: (props: {
    page: string;
    comfortFeedback: ComfortFeedbackRecord[];
    comfortSaveError: string | null;
    preferences: WidgetPreferences;
    onPreferences: (value: WidgetPreferences) => void;
    onComfortFeedback: (date: string, comfort: "comfortable") => void;
    onComfortSnapshotRefresh: (date: string) => void;
    onCheckUpdate: () => void;
    updateContent: React.ReactNode;
    onClose: () => void;
  }) => <section>
    <output data-testid="control-page">{props.page}</output>
    <button onClick={props.onCheckUpdate}>check update</button>
    {props.updateContent}
    <button onClick={props.onClose}>close control</button>
    <button onClick={() => props.onPreferences({ ...props.preferences, comfortReminderEnabled: true })}>enable comfort reminder</button>
    <button onClick={() => props.onComfortFeedback(LOCAL_DATE, "comfortable")}>save comfort</button>
    <button onClick={() => props.onComfortSnapshotRefresh(LOCAL_DATE)}>refresh token snapshot</button>
    <output data-testid="comfort-state">{JSON.stringify(props.comfortFeedback)}</output>
    {props.comfortSaveError ? <p role="alert">{props.comfortSaveError}</p> : null}
  </section>,
}));

vi.mock("./lib/useComfortUsage", () => ({
  useComfortUsage: () => ({
    data: mocks.comfortUsage,
    error: false,
    refresh: mocks.refreshComfortUsage,
    localDeviceId: "device-local",
  }),
}));

vi.mock("./lib/activity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/activity")>();
  return { ...actual, recordSnapshotActivity: (...args: unknown[]) => mocks.recordSnapshotActivity(...args) };
});

vi.mock("./lib/comfortFeedback", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/comfortFeedback")>();
  return {
    ...actual,
    getPersonComfortPromptTarget: () => mocks.promptTarget,
    nextComfortReminderAt: () => new Date(Date.now() + 86_400_000),
  };
});

vi.mock("./lib/bridge", () => ({
  isTauri: () => false,
  createAutomaticBackup: vi.fn(async () => undefined),
  exportAppData: vi.fn(async () => null),
  fetchClaudeQuota: (manual: boolean) => mocks.fetchClaudeQuota(manual),
  fetchClaudeResetForecast: vi.fn(async () => null),
  fetchClaudeUsage: vi.fn(async () => null),
  fetchGeminiQuota: vi.fn(async () => ({ status: "unavailable", gemini: null, claudeGpt: null, plan: null, observedAt: null, message: null })),
  fetchCodexResetForecast: vi.fn(async () => null),
  fetchWebsiteResetProbability: vi.fn(async () => null),
  fetchSnapshots: (...args: unknown[]) => mocks.fetchSnapshots(...args),
  getAppDiagnostics: vi.fn(async () => ({ appVersion: "test", platform: "test", configDirectory: "/tmp", preferencesBackupAvailable: false, runtimeBackupAvailable: false })),
  getAutostartEnabled: vi.fn(async () => false),
  getPreferences: (...args: unknown[]) => mocks.getPreferences(...args),
  getRuntimeState: (...args: unknown[]) => mocks.getRuntimeState(...args),
  getVolcengineDiagnostics: vi.fn(async () => null),
  getWidgetCorner: vi.fn(async () => "right-bottom"),
  importAppData: vi.fn(async () => null),
  listenDesktopEvents: vi.fn(async () => () => undefined),
  openControlCenterWindow: vi.fn(async () => undefined),
  closeControlCenterWindow: vi.fn(async () => undefined),
  openExternalUrl: vi.fn(async () => undefined),
  reconnectVolcengine: vi.fn(async () => null),
  reportPreviewMetrics: vi.fn(async () => undefined),
  resizeWidgetToContent: vi.fn(async () => undefined),
  restoreLatestBackup: vi.fn(async () => null),
  sendDesktopNotification: (...args: unknown[]) => mocks.sendDesktopNotification(...args),
  setAlwaysOnTop: vi.fn(async () => DEFAULT_WIDGET_PREFERENCES),
  setAutostartEnabled: vi.fn(async (enabled: boolean) => enabled),
  setWidgetExpanded: vi.fn(async () => undefined),
  syncCompactWidgetSize: vi.fn(async () => undefined),
  startDragging: vi.fn(async () => undefined),
  updatePreferences: vi.fn(async () => undefined),
  updateRuntimeState: (...args: unknown[]) => mocks.updateRuntimeState(...args),
}));

vi.mock("./lib/appUpdate", () => ({
  checkForAppUpdate: vi.fn(async () => null),
  discardAppUpdate: vi.fn(async () => undefined),
  downloadAppUpdate: vi.fn(async () => undefined),
  installAppUpdate: vi.fn(async () => undefined),
  openReleasePage: vi.fn(async () => undefined),
}));

vi.mock("./lib/windowTransition", () => ({
  prepareSurfaceCrossfade: () => ({ start: vi.fn(), cancel: vi.fn() }),
  waitForSurfacePaint: vi.fn(async () => undefined),
}));

const snapshot: ProviderSnapshot = {
  provider: "codex",
  displayName: "CODEX",
  plan: "PRO",
  shortWindow: null,
  weeklyWindow: null,
  resetCredits: null,
  updatedAt: "2026-09-10T04:00:00.000Z",
  status: "ok",
  message: null,
};

const tokenSnapshot = {
  localDate: LOCAL_DATE,
  observedAt: "2026-09-09T00:00:00.000Z",
  metricVersion: "p020-person-calendar-token-v1",
  coverage: "complete" as const,
  inputTokens: 4_000_000,
  cachedInputTokens: 1_000_000,
  outputTokens: 1_000_000,
  reasoningTokens: 500_000,
  totalTokens: 6_000_000,
  models: [],
  deviceIds: ["device-local"],
  missingDeviceIds: [],
  incompleteDeviceIds: [],
};

function feedback(comfort: ComfortFeedbackRecord["comfort"] = "idle"): ComfortFeedbackRecord {
  return {
    localDate: LOCAL_DATE,
    observedAt: "2026-09-09T00:00:00.000Z",
    comfort,
    personId: "person-a",
    personName: "成员甲",
    tokenSnapshot,
    observedUsedPercent: null,
    usageObservedAt: null,
    usageCoverage: "unavailable",
    usageSource: "unavailable",
    curveVersion: "p014-t014-ordinal-map-v3",
  };
}

function usage(): TokeiUsage {
  return {
    fetchedAt: "2026-09-10T04:00:00.000Z",
    status: "ready",
    devices: [],
    warnings: [],
    projectBreakdownAvailable: false,
    groups: [{ id: "person-a", name: "成员甲", deviceIds: ["device-local"] }],
    defaultGroupId: "person-a",
    localGroupId: "person-a",
  };
}

beforeEach(() => {
  vi.mocked(checkForAppUpdate).mockReset().mockResolvedValue(null);
  vi.mocked(downloadAppUpdate).mockReset().mockResolvedValue(undefined);
  vi.mocked(installAppUpdate).mockReset().mockResolvedValue(undefined);
  vi.mocked(closeControlCenterWindow).mockReset().mockResolvedValue(undefined);
  vi.mocked(setWidgetExpanded).mockClear();
  vi.mocked(syncCompactWidgetSize).mockClear();
  vi.mocked(openControlCenterWindow).mockClear();
  vi.mocked(savePersonPlan).mockReset().mockResolvedValue(undefined);
  vi.mocked(fetchCodexResetForecast).mockReset().mockResolvedValue(null);
  vi.mocked(fetchWebsiteResetProbability).mockReset().mockResolvedValue(null);
  mocks.getSyncedComfortFeedback.mockReset().mockResolvedValue([]);
  mocks.promptTarget = null;
  mocks.initialRuntime = { ...structuredClone(EMPTY_RUNTIME_STATE), comfortPersonId: "person-a", comfortFeedback: [feedback()] };
  mocks.comfortUsage = usage();
  mocks.fetchSnapshots.mockReset().mockResolvedValue([snapshot]);
  mocks.getPreferences.mockReset().mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, quietHoursStart: 0, quietHoursEnd: 0 });
  mocks.getRuntimeState.mockReset().mockImplementation(async () => structuredClone(mocks.initialRuntime));
  mocks.updateRuntimeState.mockReset().mockResolvedValue(undefined);
  mocks.sendDesktopNotification.mockReset().mockResolvedValue(true);
  mocks.refreshComfortUsage.mockReset().mockImplementation(async () => usage());
  mocks.recordSnapshotActivity.mockReset().mockImplementation((state: RuntimeState) => ({ state, createdEvents: [], notificationCandidates: [] }));
});

afterEach(() => {
  cleanup();
  vi.clearAllTimers();
  vi.useRealTimers();
});

async function expandApp(): Promise<void> {
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "expand" }));
  await screen.findByRole("button", { name: "save comfort" });
}

it("refreshes Claude at the 5h boundary and when the user asks to refresh quotas", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date("2026-11-11T13:59:55Z"));
  const beforeReset: ClaudeQuota = {
    status: "ok",
    fiveHour: { usedPercent: 85, resetsAt: "2026-11-11T14:00:00Z" },
    sevenDay: { usedPercent: 40, resetsAt: null },
    sevenDayOpus: null, sevenDaySonnet: null, plan: "max", observedAt: new Date().toISOString(), message: null,
  };
  mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, claudeEnabled: true, cockpitMode: "claude" });
  mocks.fetchClaudeQuota.mockReset().mockResolvedValueOnce(beforeReset)
    .mockResolvedValue({ ...beforeReset, fiveHour: { usedPercent: 0, resetsAt: null } });

  await act(async () => { render(<App />); });
  expect(mocks.fetchClaudeQuota.mock.calls).toEqual([[false]]);
  await act(async () => { await vi.advanceTimersByTimeAsync(5_500); });
  expect(mocks.fetchClaudeQuota.mock.calls).toEqual([[false], [true]]);

  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "expand" })); });
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "quota refresh" })); });
  expect(mocks.fetchClaudeQuota).toHaveBeenLastCalledWith(true);
});

describe("App comfort persistence regressions", () => {
  it.each(["system", "smiley", "wenkai", "times", "fz-song"] as const)("applies the saved %s font to every app surface", async (fontFamily) => {
    mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, fontFamily, fontScale: 1.75 });
    await expandApp();
    expect(document.documentElement.dataset.fontFamily).toBe(fontFamily);
    expect(document.documentElement.style.getPropertyValue("--ui-font-scale")).toBe("1.75");
  });

  it("applies the persisted no-blur setting to every app surface", async () => {
    mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, backgroundBlur: false });
    await expandApp();
    expect(document.documentElement.dataset.backgroundBlur).toBe("false");
  });
  it.each([null, 83])("shows a scheduled bell without replacing the history estimate %s", async (websiteChance) => {
    const now = Date.now();
    mocks.fetchSnapshots.mockResolvedValue([{ ...snapshot, updatedAt: new Date(now).toISOString(), weeklyWindow: { remainingPercent: 26, windowSeconds: 604800, resetsAt: new Date(now + 5 * 86_400_000).toISOString() } }]);
    vi.mocked(fetchCodexResetForecast).mockResolvedValue({ score: 67.6, tomorrowRiskPercent: 67.6, historySampleCount: 12, windowHours: 24, fetchedAt: new Date(now).toISOString(), resetAnnounced: false, sourceUrl: "https://codex-resets.com/",
      watchCheckedAt: new Date(now).toISOString(), activeWatch: { signalKind: "scheduled", level: "strong", resetChancePercent: null, observedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 3_600_000).toISOString() } });
    if (websiteChance !== null) vi.mocked(fetchWebsiteResetProbability).mockResolvedValue({ level: "elevated", resetChancePercent: websiteChance, checkedAt: new Date(now).toISOString(), observedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 86_400_000).toISOString(), episodeId: "test-ballot" });
    await expandApp();
    expect(screen.getByTestId("reset-sources")).toHaveTextContent('"signalKind":"scheduled"');
    expect(screen.getByTestId("reset-sources")).toHaveTextContent('"website":null');
    expect(screen.getByTestId("reset-sources")).toHaveTextContent('"planning":67.6');
  });
  it("does not leave an expired scheduled bell visible", async () => {
    const now = Date.now();
    vi.mocked(fetchCodexResetForecast).mockResolvedValue({ score: 67.6, tomorrowRiskPercent: 67.6, historySampleCount: 12, windowHours: 24, fetchedAt: new Date(now).toISOString(), resetAnnounced: false, sourceUrl: "https://codex-resets.com/",
      watchCheckedAt: new Date(now).toISOString(), activeWatch: { signalKind: "scheduled", level: "strong", resetChancePercent: null, observedAt: new Date(now - 3_600_000).toISOString(), expiresAt: new Date(now - 60_000).toISOString() } });
    await expandApp();
    expect(screen.getByTestId("reset-sources")).not.toHaveTextContent('"signalKind":"scheduled"');
  });
  it("collapses after opening the reset-watch website even without mouseleave", async () => {
    await expandApp();
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === true)).toBe(true));
    vi.mocked(setWidgetExpanded).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "open reset watch" }));
    await waitFor(() => expect(openExternalUrl).toHaveBeenCalledWith("https://codex-resets.com/"));
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === false)).toBe(true));
  });
  it("collapses with an unanswered comfort check-in and shows it again on expand", async () => {
    mocks.initialRuntime = { ...structuredClone(EMPTY_RUNTIME_STATE), comfortPersonId: "person-a" };
    mocks.promptTarget = { localDate: LOCAL_DATE, isCatchUp: true };

    render(<App />);
    expect(await screen.findByTestId("pending-comfort")).toHaveTextContent(LOCAL_DATE);
    expect(screen.queryByRole("button", { name: "keep comfort curve" })).not.toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === true)).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "leave widget" }));
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === false)).toBe(true));
    expect(await screen.findByRole("button", { name: "expand" })).toBeInTheDocument();
    expect(mocks.initialRuntime.comfortFeedback).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "expand" }));
    expect(await screen.findByTestId("pending-comfort")).toHaveTextContent(LOCAL_DATE);
  });
  it("honors a saved reminder opt-out and resumes reminders from settings", async () => {
    mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, comfortReminderEnabled: false });
    mocks.promptTarget = { localDate: LOCAL_DATE, isCatchUp: true };

    await expandApp();
    expect(screen.getByTestId("pending-comfort")).toHaveTextContent("none");
    expect(screen.getByTestId("comfort-state")).toHaveTextContent('"comfort":"idle"');
    expect(mocks.updateRuntimeState.mock.calls.every(([state]) => state.comfortPromptedDates.length === 0)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "enable comfort reminder" }));
    await waitFor(() => expect(screen.getByTestId("pending-comfort")).toHaveTextContent(LOCAL_DATE));
    expect(updatePreferences).toHaveBeenLastCalledWith(expect.objectContaining({ comfortReminderEnabled: true }));
  });
  it.each([13, 14])("offers to keep the comfort curve after 14 answered days (%i recorded)", async (days) => {
    const records = Array.from({ length: days }, (_, index) => ({
      ...feedback(),
      localDate: `2026-08-${String(index + 1).padStart(2, "0")}`,
    }));
    mocks.initialRuntime = {
      ...structuredClone(EMPTY_RUNTIME_STATE), comfortPersonId: "person-a",
      comfortFeedback: [...records, { ...feedback(), personId: "person-b" }],
    };
    mocks.promptTarget = { localDate: LOCAL_DATE, isCatchUp: true };

    render(<App />);
    expect(await screen.findByTestId("pending-comfort")).toHaveTextContent(LOCAL_DATE);
    const accept = screen.queryByRole("button", { name: "keep comfort curve" });
    if (days === 13) {
      expect(accept).not.toBeInTheDocument();
      return;
    }
    expect(accept).toBeInTheDocument();
    fireEvent.click(accept!);
    expect(screen.getByTestId("pending-comfort")).toHaveTextContent("none");
    expect(updatePreferences).toHaveBeenLastCalledWith(expect.objectContaining({ comfortReminderEnabled: false }));
    expect(JSON.parse(screen.getByTestId("comfort-state").textContent ?? "[]")).toHaveLength(15);
  });
  it("keeps the open panel anchored when switching back to a mode with a comfort check-in", async () => {
    mocks.initialRuntime = { ...structuredClone(EMPTY_RUNTIME_STATE), comfortPersonId: "person-a" };
    mocks.promptTarget = { localDate: LOCAL_DATE, isCatchUp: true };
    mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, claudeEnabled: true });

    render(<App />);
    expect(await screen.findByTestId("pending-comfort")).toHaveTextContent(LOCAL_DATE);
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0])).toBe(true));
    vi.mocked(setWidgetExpanded).mockClear();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "switch to Claude" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "switch to AI" })); });

    expect(screen.getByTestId("pending-comfort")).toHaveTextContent(LOCAL_DATE);
    expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0])).toBe(false);
  });
  it("opens the requested menu bar page and switches tabs without resizing again", async () => {
    render(<App />);
    await screen.findByRole("button", { name: "expand" });
    const openFromMenu = vi.mocked(listenDesktopEvents).mock.lastCall?.[0].onControlCenter;
    expect(openFromMenu).toBeDefined();

    act(() => openFromMenu?.("settings"));
    expect(await screen.findByTestId("control-page")).toHaveTextContent("settings");
    expect(openControlCenterWindow).toHaveBeenCalledOnce();

    act(() => openFromMenu?.("usage"));
    expect(screen.getByTestId("control-page")).toHaveTextContent("usage");
    expect(openControlCenterWindow).toHaveBeenCalledOnce();
  });

  it("cancels pending collapse when control center opens", async () => {
    await expandApp();
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === true)).toBe(true));
    vi.mocked(setWidgetExpanded).mockClear();
    vi.mocked(openControlCenterWindow).mockClear();
    fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
    await waitFor(() => expect(openControlCenterWindow).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === false)).toBe(false);
  });
  it("defaults to the history estimate, supports a persisted manual scenario, and restores the estimate", async () => {
    mocks.fetchSnapshots.mockResolvedValue([{ ...snapshot, updatedAt: new Date().toISOString(), weeklyWindow: { remainingPercent: 26, windowSeconds: 604800, resetsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() } }]);
    mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, resetRiskManualEnabled: true, resetRiskOverridePercent: 10 });
    vi.mocked(fetchCodexResetForecast).mockResolvedValue({ score: 67.6, tomorrowRiskPercent: 67.6, historySampleCount: 12, windowHours: 24, fetchedAt: new Date().toISOString(), resetAnnounced: false, sourceUrl: "https://codex-resets.com/" });
    await expandApp();
    expect(screen.getByTestId("reset-sources")).toHaveTextContent('"model":67.6');
    expect(screen.getByTestId("reset-sources")).toHaveTextContent('"planning":67.6');
    fireEvent.click(screen.getByRole("button", { name: "manual risk" }));
    await waitFor(() => expect(screen.getByTestId("reset-sources")).toHaveTextContent('"planning":70'));
    expect(savePersonPlan).toHaveBeenLastCalledWith(planDateKey(new Date()), "resetRiskOverridePercent", 70);
    fireEvent.click(screen.getByRole("button", { name: "website risk" }));
    await waitFor(() => expect(screen.getByTestId("reset-sources")).toHaveTextContent('"planning":67.6'));
    expect(savePersonPlan).toHaveBeenLastCalledWith(planDateKey(new Date()), "resetRiskOverridePercent", null);
  });
  it("honors today's manual risk at startup and returns to the estimate after Beijing midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-12T15:59:45Z"));
    const checkedAt = new Date().toISOString();
    mocks.fetchSnapshots.mockResolvedValue([{ ...snapshot, updatedAt: checkedAt, weeklyWindow: { remainingPercent: 80, windowSeconds: 604800, resetsAt: new Date(Date.now() + 5 * 86_400_000).toISOString() } }]);
    mocks.getPreferences.mockResolvedValue({
      ...DEFAULT_WIDGET_PREFERENCES,
      resetRiskManualEnabled: true,
      resetRiskOverridePercent: 60,
      resetRiskLocalDate: planDateKey(new Date()),
    });
    vi.mocked(fetchCodexResetForecast).mockResolvedValue({
      score: 20, tomorrowRiskPercent: 20, historySampleCount: 12, windowHours: 24,
      fetchedAt: checkedAt, resetAnnounced: false, sourceUrl: "https://codex-resets.com/",
    });
    await expandApp();
    const risk = () => JSON.parse(screen.getByTestId("reset-sources").textContent!);
    expect(risk()).toMatchObject({ planning: 60, source: "manual" });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(risk()).toMatchObject({ planning: 20, source: "history" });
    expect(savePersonPlan).not.toHaveBeenCalled();
  });
  it("replans from the current website risk and restores the saved risk when the watch clears", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    vi.setSystemTime(new Date("2026-11-12T07:00:00Z"));
    const now = Date.now();
    const checkedAt = new Date(now).toISOString();
    mocks.fetchSnapshots.mockResolvedValue([{ ...snapshot, updatedAt: checkedAt, weeklyWindow: { remainingPercent: 99, windowSeconds: 604800, resetsAt: new Date(now + 5 * 86_400_000).toISOString() } }]);
    mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, resetRiskManualEnabled: true, resetRiskOverridePercent: 35, resetRiskLocalDate: planDateKey(new Date()) });
    const watch = { level: "elevated" as const, resetChancePercent: 65, checkedAt, observedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 86_400_000).toISOString(), episodeId: "test-watch" };
    vi.mocked(fetchCodexResetForecast).mockResolvedValue({ score: 18.6, tomorrowRiskPercent: 18.6, historySampleCount: 12, windowHours: 24, fetchedAt: checkedAt, resetAnnounced: false, sourceUrl: "https://codex-resets.com/",
      watchCheckedAt: checkedAt, activeWatch: { signalKind: "watch", level: watch.level, resetChancePercent: 65, observedAt: watch.observedAt, expiresAt: watch.expiresAt } });
    vi.mocked(fetchWebsiteResetProbability)
      .mockResolvedValueOnce(watch)
      .mockImplementationOnce(async () => ({ ...watch, checkedAt: new Date().toISOString(), resetChancePercent: 0 }));

    await expandApp();
    const readRisk = () => JSON.parse(screen.getByTestId("reset-sources").textContent!);
    expect(readRisk()).toMatchObject({ planning: 65, source: "website" });
    const watchTarget = readRisk().target;
    fireEvent.click(screen.getByRole("button", { name: "manual risk" }));
    expect(savePersonPlan).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(readRisk()).toMatchObject({ planning: 0, source: "website" });
    expect(readRisk().target).toBeLessThan(watchTarget);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(readRisk()).toMatchObject({ planning: 35, source: "manual" });
    expect(savePersonPlan).not.toHaveBeenCalled();
  });
  it("reports a failed sync read without clearing feedback", async () => {
    mocks.getSyncedComfortFeedback.mockRejectedValueOnce(new Error("comfort_snapshot_invalid"));
    await expandApp();
    expect(await screen.findByRole("alert")).toHaveTextContent("同步体验暂时无法读取，本地记录已保留。");
    expect(screen.getByTestId("comfort-state")).toHaveTextContent('"comfort":"idle"');
  });
  it("merges a sync result against current feedback, preserving edits made while it loads", async () => {
    let resolveSync!: (value: ComfortFeedbackRecord[]) => void;
    mocks.getSyncedComfortFeedback.mockReturnValueOnce(new Promise<ComfortFeedbackRecord[]>(resolve => { resolveSync = resolve; }));
    await expandApp();
    fireEvent.click(screen.getByRole("button", { name: "save comfort" }));
    await waitFor(() => expect(screen.getByTestId("comfort-state")).toHaveTextContent('"comfort":"comfortable"'));
    await waitFor(() => expect(mocks.updateRuntimeState).toHaveBeenCalled());
    resolveSync([feedback(), { ...feedback(), personId: "person-b" }]);
    await waitFor(() => {
      const persisted = mocks.updateRuntimeState.mock.calls.at(-1)?.[0] as RuntimeState;
      expect(persisted.comfortFeedback.find(r => r.personId === "person-a")?.comfort).toBe("comfortable");
      expect(persisted.comfortFeedback.find(r => r.personId === "person-b")).toBeDefined();
    });
  });
  it("preserves feedback saved while a quota notification is pending", async () => {
    let resolveNotification!: (value: boolean) => void;
    const pendingNotification = new Promise<boolean>((resolve) => { resolveNotification = resolve; });
    mocks.recordSnapshotActivity
      .mockImplementationOnce((state: RuntimeState) => ({ state, createdEvents: [], notificationCandidates: [] }))
      .mockImplementationOnce((state: RuntimeState) => ({
        state: { ...state, events: [{ id: "quota-event", provider: "codex", kind: "quota", occurredAt: new Date().toISOString(), title: "Quota changed", detail: "test" }, ...state.events] },
        createdEvents: [],
        notificationCandidates: [{ key: "quota-event", event: { id: "quota-event", provider: "codex", kind: "quota", occurredAt: new Date().toISOString(), title: "Quota changed", detail: "test" } }],
      }));
    mocks.sendDesktopNotification.mockReturnValueOnce(pendingNotification);

    await expandApp();
    await waitFor(() => expect(mocks.sendDesktopNotification).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "save comfort" }));
    await waitFor(() => expect(screen.getByTestId("comfort-state")).toHaveTextContent('"comfort":"comfortable"'));

    resolveNotification(true);
    await waitFor(() => {
      const persisted = mocks.updateRuntimeState.mock.calls.at(-1)?.[0] as RuntimeState;
      expect(persisted.comfortFeedback[0]?.comfort).toBe("comfortable");
      expect(persisted.events[0]?.id).toBe("quota-event");
    });
  });

  it("keeps a complete saved snapshot when an explicit token refresh fails", async () => {
    mocks.refreshComfortUsage.mockRejectedValueOnce(new Error("offline"));
    await expandApp();
    await waitFor(() => expect(mocks.recordSnapshotActivity).toHaveBeenCalledTimes(2));
    mocks.updateRuntimeState.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "refresh token snapshot" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("刷新失败，已保留原来的分摊记录。");
    expect(screen.getByTestId("comfort-state")).toHaveTextContent('"coverage":"complete"');
    expect(screen.getByTestId("comfort-state")).toHaveTextContent('"totalTokens":6000000');
    expect(mocks.updateRuntimeState).not.toHaveBeenCalled();
  });
});

const availableUpdate: AppUpdateInfo = {
  version: "0.4.0", body: null, date: null, platform: "windows",
  channel: "stable", releaseUrl: "", automaticInstall: true,
};

it("does not check, download or show a background update without opt-in", async () => {
  vi.useFakeTimers();
  vi.mocked(checkForAppUpdate).mockResolvedValue(availableUpdate);
  render(<App />);
  await act(async () => {});
  await act(async () => {
    await vi.advanceTimersByTimeAsync(12_000);
    window.dispatchEvent(new Event("online"));
  });
  expect(checkForAppUpdate).not.toHaveBeenCalled();
  expect(downloadAppUpdate).not.toHaveBeenCalled();
  expect(installAppUpdate).not.toHaveBeenCalled();
});

it("downloads automatically after opt-in and still waits for install confirmation", async () => {
  mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, automaticUpdates: true });
  vi.mocked(checkForAppUpdate).mockResolvedValue(availableUpdate);
  await expandApp();
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(checkForAppUpdate).toHaveBeenCalledOnce();
  expect(downloadAppUpdate).toHaveBeenCalledOnce();
  expect(screen.getByTestId("panel-state")).toHaveTextContent("update");
  expect(installAppUpdate).not.toHaveBeenCalled();
});

it("does not start a download after the user turns off an in-flight background check", async () => {
  mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, automaticUpdates: true });
  let finishCheck!: (info: AppUpdateInfo) => void;
  vi.mocked(checkForAppUpdate).mockReturnValueOnce(new Promise(resolve => { finishCheck = resolve; }));
  await expandApp();
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(checkForAppUpdate).toHaveBeenCalledOnce();
  await act(async () => {
    vi.mocked(listenDesktopEvents).mock.lastCall?.[0].onPreferences?.(DEFAULT_WIDGET_PREFERENCES);
    finishCheck(availableUpdate);
  });
  expect(discardAppUpdate).toHaveBeenCalled();
  expect(downloadAppUpdate).not.toHaveBeenCalled();
  expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
});

it("finishes a running background download silently if opt-in is turned off", async () => {
  mocks.getPreferences.mockResolvedValue({ ...DEFAULT_WIDGET_PREFERENCES, automaticUpdates: true });
  vi.mocked(checkForAppUpdate).mockResolvedValue(availableUpdate);
  let finishDownload!: () => void;
  vi.mocked(downloadAppUpdate).mockReturnValueOnce(new Promise(resolve => { finishDownload = resolve; }));
  await expandApp();
  await act(async () => window.dispatchEvent(new Event("online")));
  expect(downloadAppUpdate).toHaveBeenCalledOnce();
  await act(async () => {
    vi.mocked(listenDesktopEvents).mock.lastCall?.[0].onPreferences?.(DEFAULT_WIDGET_PREFERENCES);
    finishDownload();
  });
  expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
  expect(installAppUpdate).not.toHaveBeenCalled();
});

it("keeps checking, download progress, ready and installation inside Settings", async () => {
  vi.mocked(checkForAppUpdate).mockResolvedValueOnce({ version: "0.4.0", body: null, date: null, platform: "windows", channel: "stable", releaseUrl: "", automaticInstall: true });
  let finishDownload!: () => void;
  vi.mocked(downloadAppUpdate).mockImplementationOnce(async onProgress => {
    onProgress({ downloadedBytes: 42, totalBytes: 100, percent: 42 });
    await new Promise<void>(resolve => { finishDownload = resolve; });
  });
  await expandApp();
  fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
  fireEvent.click(screen.getByRole("button", { name: "check update" }));
  fireEvent.click(await screen.findByRole("button", { name: copy["zh-CN"].updateDownload }));
  expect(await screen.findByRole("progressbar")).toHaveAttribute("value", "42");
  expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
  await act(async () => finishDownload());
  const restart = await screen.findByRole("button", { name: "重启并安装" });
  expect(installAppUpdate).not.toHaveBeenCalled();
  expect(closeControlCenterWindow).not.toHaveBeenCalled();
  fireEvent.click(restart);
  await waitFor(() => expect(installAppUpdate).toHaveBeenCalledOnce());
  expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
  expect(screen.getByRole("status", { name: "更新状态" })).toHaveTextContent("安装");
});

it("checks the update source again when an older installer is ready", async () => {
  vi.mocked(checkForAppUpdate)
    .mockResolvedValueOnce(availableUpdate)
    .mockResolvedValueOnce({ ...availableUpdate, version: "1.1.1" });
  await expandApp();
  fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
  fireEvent.click(screen.getByRole("button", { name: "check update" }));
  fireEvent.click(await screen.findByRole("button", { name: copy["zh-CN"].updateDownload }));
  await screen.findByRole("button", { name: "重启并安装" });

  fireEvent.click(screen.getByRole("button", { name: "check update" }));
  expect(await screen.findByRole("status", { name: "更新状态" })).toHaveTextContent("1.1.1");
  expect(checkForAppUpdate).toHaveBeenCalledTimes(2);
  expect(downloadAppUpdate).toHaveBeenCalledOnce();
  expect(screen.queryByRole("button", { name: "重启并安装" })).not.toBeInTheDocument();
});

it("keeps a failed update check and retry inside Settings", async () => {
  vi.mocked(checkForAppUpdate).mockRejectedValueOnce(new Error("synthetic network failure")).mockResolvedValueOnce(null);
  await expandApp();
  fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
  fireEvent.click(screen.getByRole("button", { name: "check update" }));
  fireEvent.click(await screen.findByRole("button", { name: "重试" }));
  await waitFor(() => expect(screen.getByRole("status", { name: "更新状态" })).toHaveTextContent(copy["zh-CN"].updateCurrentTitle));
  expect(closeControlCenterWindow).not.toHaveBeenCalled();
  expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
});

describe("App control surface regressions", () => {
  it("shows pets for the current cockpit mode before expanding and after switching modes", async () => {
    mocks.getPreferences.mockResolvedValue({
      ...DEFAULT_WIDGET_PREFERENCES,
      codexFocusMode: true,
      cockpitMode: "codex",
      claudeEnabled: true,
      geminiEnabled: true,
      petsEnabled: true,
    });
    render(<App />);
    const pets = () => Array.from(screen.getByRole("group", { name: "宠物" }).querySelectorAll("[data-pet]"), pet => pet.getAttribute("data-pet"));
    const expand = await screen.findByRole("button", { name: "expand" });
    expect(pets()).toEqual(["codex"]);
    fireEvent.click(expand);
    expect(pets()).toEqual(["codex"]);
    for (const [mode, expectedPets] of [
      ["AI", ["codex", "claude", "gemini"]],
      ["Claude", ["claude"]],
      ["Gemini", ["gemini"]],
      ["Codex", ["codex"]],
    ] as const) {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: `switch to ${mode}` })); });
      expect(pets()).toEqual(expectedPets);
    }
    fireEvent.click(screen.getByRole("button", { name: "leave widget" }));
    await screen.findByRole("button", { name: "expand" });
    expect(pets()).toEqual(["codex"]);
  });

  it("keeps progress, user-confirmed install failures and retry in settings", async () => {
    vi.mocked(checkForAppUpdate).mockResolvedValue({ version: "0.4.0", body: null, date: null, platform: "windows", channel: "stable", releaseUrl: "", automaticInstall: true });
    let finishDownload!: () => void;
    vi.mocked(downloadAppUpdate).mockImplementation(onProgress => {
      onProgress({ percent: 42, downloadedBytes: 42, totalBytes: 100 });
      return new Promise<void>(resolve => { finishDownload = resolve; });
    });
    vi.mocked(installAppUpdate).mockRejectedValue(new Error("Synthetic installer failure"));
    await expandApp();
    fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
    await waitFor(() => expect(openControlCenterWindow).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole("button", { name: "check update" }));
    fireEvent.click(await screen.findByRole("button", { name: "后台下载" }));
    expect(await screen.findByRole("progressbar")).toHaveAttribute("value", "42");
    expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
    expect(closeControlCenterWindow).not.toHaveBeenCalled();
    await act(async () => finishDownload());
    const install = await screen.findByRole("button", { name: "重启并安装" });
    expect(installAppUpdate).not.toHaveBeenCalled();
    fireEvent.click(install);
    await screen.findByText("Synthetic installer failure");
    expect(installAppUpdate).toHaveBeenCalledOnce();
    expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
    expect(closeControlCenterWindow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await screen.findByRole("button", { name: "后台下载" });
    expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
  });

  it.each(["update", "diagnostics"])("keeps the %s panel visible when leaving control center", async (panel) => {
    await expandApp();
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === true)).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
    await waitFor(() => expect(openControlCenterWindow).toHaveBeenCalledOnce());
    vi.mocked(setWidgetExpanded).mockClear();

    fireEvent.click(screen.getByRole("button", { name: panel === "update" ? "check update" : "open diagnostics" }));

    if (panel === "update") {
      await screen.findByRole("status", { name: "更新状态" });
      expect(closeControlCenterWindow).not.toHaveBeenCalled();
      expect(screen.getByTestId("panel-state")).toHaveTextContent("none");
    } else {
      await waitFor(() => expect(closeControlCenterWindow).toHaveBeenCalledOnce());
      expect(await screen.findByTestId("panel-state")).toHaveTextContent(panel);
    }
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(screen.queryByRole("button", { name: "expand" })).not.toBeInTheDocument();
    expect(vi.mocked(setWidgetExpanded).mock.calls.filter(call => call[0] === false)).toHaveLength(0);
  });

  it.each([false, true])("collapses on pointer exit with an old keep-expanded preference (Codex focus: %s)", async (codexFocusMode) => {
    const legacyPreferences = { ...DEFAULT_WIDGET_PREFERENCES, stayExpanded: true, codexFocusMode, geminiEnabled: true };
    mocks.getPreferences.mockResolvedValue(legacyPreferences);
    await expandApp();
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === true)).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "leave widget" }));

    expect(await screen.findByRole("button", { name: "expand" })).toBeInTheDocument();
    expect(vi.mocked(setWidgetExpanded).mock.calls.filter(call => call[0] === false)).toHaveLength(1);
  });

  it("collapses only once on explicit control center close with an old keep-expanded preference", async () => {
    const legacyPreferences = {
      ...DEFAULT_WIDGET_PREFERENCES, stayExpanded: true, codexFocusMode: true, geminiEnabled: true, cockpitMode: "ai" as const,
    };
    mocks.getPreferences.mockResolvedValue(legacyPreferences);
    await expandApp();
    await waitFor(() => expect(vi.mocked(setWidgetExpanded).mock.calls.some(call => call[0] === true)).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "leave then open control" }));
    await waitFor(() => expect(openControlCenterWindow).toHaveBeenCalledOnce());
    vi.mocked(setWidgetExpanded).mockClear();
    vi.mocked(syncCompactWidgetSize).mockClear();

    fireEvent.click(screen.getByRole("button", { name: "close control" }));

    await waitFor(() => expect(closeControlCenterWindow).toHaveBeenCalledOnce());
    expect(await screen.findByRole("button", { name: "expand" })).toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(vi.mocked(syncCompactWidgetSize)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(setWidgetExpanded).mock.calls.filter(call => call[0] === false)).toHaveLength(0);
  });
});
