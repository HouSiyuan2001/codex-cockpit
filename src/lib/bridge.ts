import { invoke as invokeWidgetCommand } from "@tauri-apps/api/core";
import type { MenuBarQuotas } from "./menuBarQuota";
import type { AppDiagnostics, CapsuleCorner, ClaudeQuota, SharedClaudeQuota, ClaudeResetForecast, ClaudeUsageReport, CodexDailyUsage, GeminiQuota, ProviderSnapshot, ResetForecast, RuntimeState, VolcengineDiagnostics, WebsiteResetProbability, WidgetPreferences, WindowCompactLayout } from "../types";
import { normalizeCapsuleCorner } from "./geminiCockpit";
import { CLAUDE_RESETS_URL } from "./externalLinks";
import { EMPTY_RUNTIME_STATE, normalizeRuntimeState } from "./activity";
import { DEFAULT_WIDGET_PREFERENCES } from "./preferences";
import { localDateKey as usageDateKeyCalendar, usageDateKey } from "./usageDay";
import { animateWidgetMorph, clearWidgetMorph, usesWidgetMorph } from "./widgetMorph";
import type { WidgetMorphGeometry } from "./widgetMorph";
import { waitForSurfacePaint } from "./windowTransition";

const defaultPreferences = DEFAULT_WIDGET_PREFERENCES;

interface WidgetWorkArea {
  position: { x: number; y: number };
  size: { width: number; height: number };
}

// Keep the work area selected while the capsule is still compact. Once the
// large panel straddles a display boundary, currentMonitor() can change and a
// later content resize would otherwise jump the panel to another display.
let widgetAnchorWorkArea: WidgetWorkArea | null = null;

async function readCurrentWorkArea(): Promise<WidgetWorkArea | null> {
  const { currentMonitor } = await import("@tauri-apps/api/window");
  const monitor = await currentMonitor().catch(() => null);
  return monitor ? {
    position: { x: monitor.workArea.position.x, y: monitor.workArea.position.y },
    size: { width: monitor.workArea.size.width, height: monitor.workArea.size.height },
  } : null;
}

const mockSnapshots: ProviderSnapshot[] = [{
  provider: "codex",
  displayName: "CODEX",
  plan: "PRO",
  shortWindow: null,
  weeklyWindow: { remainingPercent: 74, resetsAt: new Date(Date.now() + 3.2 * 86_400_000).toISOString(), windowSeconds: 604_800 },
  resetCredits: 1,
  resetCreditExpiresAt: [new Date(Date.now() + 9 * 86_400_000).toISOString()],
  rateLimitSnapshot: {
    source: "app-server",
    usedPercent: 26,
    windowDurationMins: 10_080,
    resetsAt: new Date(Date.now() + 3.2 * 86_400_000).toISOString(),
    observedAt: new Date().toISOString(),
  },
  updatedAt: new Date().toISOString(),
  status: "ok",
  message: null,
}, {
  provider: "qoder",
  displayName: "QODER",
  plan: "PRO",
  shortWindow: null,
  weeklyWindow: null,
  resetCredits: null,
  balanceRemaining: 1280,
  balanceUnit: "credits",
  updatedAt: new Date().toISOString(),
  status: "ok",
  message: null,
}, {
  provider: "trae",
  displayName: "TRAE",
  plan: "Pro",
  shortWindow: null,
  weeklyWindow: null,
  resetCredits: null,
  balanceRemaining: 350,
  balanceUnit: "credits",
  updatedAt: new Date().toISOString(),
  status: "ok",
  message: null,
}, {
  provider: "workbuddy",
  displayName: "WORKBUDDY",
  plan: null,
  shortWindow: null,
  weeklyWindow: null,
  resetCredits: null,
  balanceRemaining: 420,
  balanceUnit: "credits",
  updatedAt: new Date().toISOString(),
  status: "ok",
  message: null,
}, {
  provider: "volcengine",
  displayName: "VOLCENGINE",
  plan: "CODING",
  shortWindow: { remainingPercent: 88, resetsAt: new Date(Date.now() + 3 * 3_600_000).toISOString(), windowSeconds: 18_000 },
  weeklyWindow: { remainingPercent: 86, resetsAt: new Date(Date.now() + 5.4 * 86_400_000).toISOString(), windowSeconds: 604_800 },
  monthlyWindow: { remainingPercent: 45, resetsAt: new Date(Date.now() + 20.4 * 86_400_000).toISOString(), windowSeconds: 31 * 86_400 },
  resetCredits: null,
  updatedAt: new Date().toISOString(),
  status: "ok",
  message: null,
}, {
  provider: "antigravity",
  displayName: "ANTIGRAVITY",
  plan: "Google AI Pro",
  shortWindow: { remainingPercent: 68, resetsAt: new Date(Date.now() + 4.1 * 3_600_000).toISOString(), windowSeconds: 18_000 },
  weeklyWindow: null,
  resetCredits: null,
  updatedAt: new Date().toISOString(),
  status: "ok",
  message: null,
}];

const mockVolcengineDiagnostics: VolcengineDiagnostics = {
  installed: true,
  executablePath: "~/AppData/Roaming/npm/arkcli.cmd",
  executableSource: "PATH",
  stalePath: false,
  cliVersion: "arkcli version 1.0.3",
  authenticated: true,
  authMethod: "sso",
  profileName: "coding-plan_personal",
  profileType: "coding-plan",
  profileRegion: "cn-beijing",
  recommendedProfile: true,
  lastError: null,
};

let widgetTransition: Promise<void> = Promise.resolve();
let preferenceWriteRunning = false;
let pendingPreferenceWrite: {
  operation: () => Promise<void>;
  waiters: Array<{ resolve: () => void; reject: (error: unknown) => void }>;
} | null = null;
let runtimeWrite: Promise<void> = Promise.resolve();
let widgetIntent = 0;
let widgetResizeIntent = 0;
// The dialog owns geometry until its explicit close. Hover, preference and
// ResizeObserver callbacks must not invalidate an opening/open dialog.
let controlCenterOwnsWindow = false;

function enqueueWidgetTransition(operation: () => Promise<void>): Promise<void> {
  const next = widgetTransition.then(operation, operation);
  widgetTransition = next.catch(() => undefined);
  return next;
}

async function drainPreferenceWrites(): Promise<void> {
  if (preferenceWriteRunning) return;
  preferenceWriteRunning = true;
  while (pendingPreferenceWrite) {
    const current = pendingPreferenceWrite;
    pendingPreferenceWrite = null;
    try {
      await current.operation();
      current.waiters.forEach(({ resolve }) => resolve());
    } catch (error) {
      current.waiters.forEach(({ reject }) => reject(error));
    }
  }
  preferenceWriteRunning = false;
}

function enqueuePreferenceWrite(operation: () => Promise<void>): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (pendingPreferenceWrite) {
      pendingPreferenceWrite.operation = operation;
      pendingPreferenceWrite.waiters.push({ resolve, reject });
    } else {
      pendingPreferenceWrite = { operation, waiters: [{ resolve, reject }] };
    }
    void drainPreferenceWrites();
  });
}

function enqueueRuntimeWrite(operation: () => Promise<void>): Promise<void> {
  const next = runtimeWrite.then(operation, operation);
  runtimeWrite = next.catch(() => undefined);
  return next;
}

export const isTauri = () => "__TAURI_INTERNALS__" in window;

export async function fetchSnapshots(force = false): Promise<ProviderSnapshot[]> {
  if (!isTauri()) return mockSnapshots;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ProviderSnapshot[]>(force ? "refresh_snapshots" : "get_snapshots");
}

export async function fetchCodexResetForecast(): Promise<ResetForecast | null> {
  if (!isTauri()) return {
    score: 62,
    windowHours: 24,
    fetchedAt: new Date().toISOString(),
    resetAnnounced: false,
    resetAt: null,
    sourceUrl: "https://codex-reset-risk-dashboard.xr08255920.workers.dev/",
    tomorrowRiskPercent: 62,
    historySampleCount: 43,
    historyResetDates: [],
    riskFactors: [],
    // Browser-only synthetic preview. Tauri always invokes the real public API.
    activeWatch: new URLSearchParams(window.location.search).get("watch") === "active" ? {
      level: "strong",
      resetChancePercent: 70,
      observedAt: new Date(Date.now() - 60_000).toISOString(),
      expiresAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
    } : null,
    watchCheckedAt: new Date().toISOString(),
  };
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ResetForecast | null>("get_codex_reset_forecast");
}

export async function fetchCodexDailyUsage(): Promise<CodexDailyUsage> {
  if (!isTauri()) return {
    localDate: usageDateKey(new Date()),
    observedUsedPercent: 6,
    sampleCount: 24,
    firstObservedAt: new Date(new Date().setHours(4, 5, 0, 0)).toISOString(),
    lastObservedAt: new Date().toISOString(),
    coverage: "complete",
    source: "codex-session-rate-limits",
  };
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<CodexDailyUsage>("get_codex_daily_usage");
}

export async function fetchWebsiteResetProbability(): Promise<WebsiteResetProbability | null> {
  if (!isTauri()) return new URLSearchParams(window.location.search).get("watch") === "active" ? {
    level: "strong", resetChancePercent: 83, episodeId: "synthetic-preview",
    observedAt: new Date(Date.now() - 60_000).toISOString(),
    expiresAt: new Date(Date.now() + 2 * 3_600_000).toISOString(),
    checkedAt: new Date().toISOString(),
  } : null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<WebsiteResetProbability | null>("get_codex_website_reset_probability");
}

export async function fetchCodexDailyUsageHistory(): Promise<CodexDailyUsage[]> {
  if (!isTauri()) return [await fetchCodexDailyUsage()];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<CodexDailyUsage[]>("get_codex_daily_usage_history");
}

function mockClaudeUsage(): ClaudeUsageReport {
  const now = new Date();
  const days = Array.from({ length: 21 }, (_, index) => {
    const date = new Date(now.getTime() - (20 - index) * 86_400_000);
    const opus = index % 7 === 5 ? 0 : 6 + ((index * 37) % 23);
    const sonnet = index % 3 === 0 ? 1.4 + (index % 5) * 0.3 : 0;
    const models = [
      ...(opus > 0 ? [{ id: "claude-opus-5-5", name: "Opus 5.5", requests: 80 + index, inputTokens: 9_000, cacheWriteTokens: 820_000, cacheReadTokens: 21_000_000, outputTokens: 310_000, costUsd: opus }] : []),
      ...(sonnet > 0 ? [{ id: "claude-sonnet-5-5", name: "Sonnet 5.5", requests: 20, inputTokens: 2_000, cacheWriteTokens: 120_000, cacheReadTokens: 3_000_000, outputTokens: 60_000, costUsd: sonnet }] : []),
    ];
    return {
      localDate: usageDateKeyCalendar(date),
      requests: models.reduce((sum, model) => sum + model.requests, 0),
      inputTokens: models.reduce((sum, model) => sum + model.inputTokens, 0),
      cacheWriteTokens: models.reduce((sum, model) => sum + model.cacheWriteTokens, 0),
      cacheReadTokens: models.reduce((sum, model) => sum + model.cacheReadTokens, 0),
      outputTokens: models.reduce((sum, model) => sum + model.outputTokens, 0),
      costUsd: opus + sonnet,
      unpricedRequests: 0,
      models,
      tasks: models.map((model, rank) => ({ ...model, id: `session-${index}-${rank}`, name: rank === 0 ? "示例会话 · 审稿回复" : "", detail: rank === 0 ? "Rcusp" : "Second brain" })),
      projects: models.map((model, rank) => ({ ...model, id: rank === 0 ? "/demo/Rcusp" : "/demo/Second brain", name: rank === 0 ? "Rcusp" : "Second brain" })),
    };
  }).filter((day) => day.costUsd > 0);
  return {
    status: "ok",
    observedAt: now.toISOString(),
    latestActivityAt: now.toISOString(),
    priceCheckedAt: "2026-11-09",
    days,
    prices: [
      { id: "claude-fable-5-2", name: "Fable 5.2", price: { input: 8, cacheWrite5m: 10, cacheWrite1h: 16, cacheRead: 0.2, output: 40 } },
      { id: "claude-opus-5-5", name: "Opus 5.5", price: { input: 4, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2, output: 20 } },
      { id: "claude-sonnet-5-5", name: "Sonnet 5.5", price: { input: 2, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1, output: 10 } },
      { id: "claude-haiku-5-5", name: "Haiku 5.5", price: { input: 0.1, cacheWrite5m: 0.125, cacheWrite1h: 0.2, cacheRead: 0.01, output: 0.5 } },
    ],
  };
}

/** Claude 5-hour and weekly limits, read-only; the browser preview uses synthetic data. */
export async function fetchClaudeQuota(manual = false): Promise<ClaudeQuota> {
  if (!isTauri()) {
    const now = Date.now();
    return {
      status: "ok",
      fiveHour: { usedPercent: 38, resetsAt: new Date(now + 2.4 * 3_600_000).toISOString() },
      sevenDay: { usedPercent: 57, resetsAt: new Date(now + 3.3 * 86_400_000).toISOString() },
      sevenDayOpus: null,
      sevenDaySonnet: null,
      plan: "max",
      observedAt: new Date(now).toISOString(),
      message: null,
    };
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ClaudeQuota>("get_claude_quota", { manual });
}

export async function fetchSharedClaudeQuota(): Promise<SharedClaudeQuota[]> {
  if (!isTauri()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<SharedClaudeQuota[]>("get_shared_claude_quota");
}

export async function claudeStatusLineConfig(): Promise<string | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("claude_statusline_config");
}

export async function loginClaudeCode(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("login_claude_code");
}

/** Recent public Claude Resets announcements for the subscription plan. */
export async function fetchClaudeResetForecast(plan: string | null): Promise<ClaudeResetForecast | null> {
  if (!isTauri()) {
    const now = Date.now();
    return {
      checkedAt: new Date(now).toISOString(),
      notice: new URLSearchParams(window.location.search).get("watch") === "active"
        ? { observedAt: new Date(now - 60_000).toISOString(), expiresAt: new Date(now + 86_400_000).toISOString(), announcementUrl: CLAUDE_RESETS_URL }
        : null,
    };
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ClaudeResetForecast | null>("get_claude_reset_forecast", { plan });
}

/** Read-only local Claude Code usage; the browser preview uses synthetic data. */
export async function fetchClaudeUsage(days = 35): Promise<ClaudeUsageReport> {
  if (!isTauri()) return mockClaudeUsage();
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ClaudeUsageReport>("get_claude_usage", { days });
}

/** Local Antigravity workspace usage; the browser preview uses synthetic data. */
export async function updateMenuBarQuotas(quotas: MenuBarQuotas, english: boolean): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("set_menu_bar_quotas", { quotas, english });
}

export async function fetchGeminiUsage(days = 35): Promise<ClaudeUsageReport> {
  if (!isTauri()) {
    const report = mockClaudeUsage();
    return { ...report, priceCheckedAt: "", prices: [], days: report.days.map(day => {
      const unpriced = (row: typeof day.models[number]) => ({ ...row, costUsd: null });
      return {
        ...day, costUsd: 0, unpricedRequests: day.requests,
        models: day.models.map((row, index) => ({
          ...unpriced(row), id: index ? "gemini-example-fast" : "gemini-example", name: index ? "Gemini Fast" : "Gemini",
        })),
        tasks: day.tasks?.map(unpriced), projects: day.projects?.map(unpriced),
      };
    }) };
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ClaudeUsageReport>("get_gemini_usage", { days });
}

export async function signInToAntigravity(): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("sign_in_to_antigravity");
}

/** Google Antigravity quota pools, read-only; the browser preview uses synthetic data. */
export async function fetchGeminiQuota(manual = false): Promise<GeminiQuota> {
  if (!isTauri()) {
    const mode = new URLSearchParams(window.location.search).get("gemini");
    const now = Date.now();
    if (mode === "unavailable" || mode === "signed_out") {
      return {
        status: mode,
        gemini: null,
        claudeGpt: null,
        plan: null,
        observedAt: new Date(now).toISOString(),
        message: mode === "signed_out" ? "Antigravity login not found." : "Antigravity quota is temporarily unavailable.",
      };
    }
    return {
      status: "ok",
      gemini: {
        fiveHour: { remainingPercent: 84, resetsAt: new Date(now + 3.2 * 3_600_000).toISOString() },
        weekly: { remainingPercent: 72, resetsAt: new Date(now + 4.5 * 86_400_000).toISOString() },
      },
      claudeGpt: {
        fiveHour: { remainingPercent: 91, resetsAt: null },
        weekly: { remainingPercent: 66, resetsAt: new Date(now + 5.1 * 86_400_000).toISOString() },
      },
      plan: "Pro",
      observedAt: new Date(now).toISOString(),
      message: null,
    };
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<GeminiQuota>("get_gemini_quota", { manual });
}

export async function getWidgetCorner(): Promise<CapsuleCorner> {
  if (!isTauri()) {
    return normalizeCapsuleCorner(new URLSearchParams(window.location.search).get("corner"));
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return normalizeCapsuleCorner(await invoke<string>("get_widget_corner"));
}

export async function snapWidgetCornerForTesting(corner: CapsuleCorner): Promise<CapsuleCorner> {
  if (!isTauri()) return corner;
  const { invoke } = await import("@tauri-apps/api/core");
  const workArea = widgetAnchorWorkArea ?? await readCurrentWorkArea();
  return normalizeCapsuleCorner(await invoke<string>("snap_widget_corner_for_testing", { corner, workArea }));
}

export async function reportPreviewMetrics(metrics: Record<string, unknown>): Promise<void> {
  if (!isTauri()) return;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("report_preview_metrics", { metrics }).catch(() => undefined);
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

export async function getVolcengineDiagnostics(): Promise<VolcengineDiagnostics> {
  if (!isTauri()) return mockVolcengineDiagnostics;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<VolcengineDiagnostics>("get_volcengine_diagnostics");
}

export async function reconnectVolcengine(): Promise<VolcengineDiagnostics> {
  if (!isTauri()) return mockVolcengineDiagnostics;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<VolcengineDiagnostics>("reconnect_volcengine");
}

export async function getPreferences(): Promise<WidgetPreferences> {
  if (!isTauri()) {
    const params = new URLSearchParams(window.location.search);
    if (import.meta.env.DEV && params.get("petPreview") === "1") {
      const providers = (params.get("providers") ?? "codex,claude,gemini").split(",");
      return {
        ...defaultPreferences,
        codexFocusMode: true,
        cockpitMode: "ai",
        petsEnabled: params.get("pets") === "1",
        codexEnabled: providers.includes("codex"),
        claudeEnabled: providers.includes("claude"),
        geminiEnabled: providers.includes("gemini"),
      };
    }
    return defaultPreferences;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<WidgetPreferences>("get_preferences");
}

export async function updatePreferences(value: WidgetPreferences): Promise<void> {
  if (!isTauri()) return;
  return enqueuePreferenceWrite(async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("set_preferences", { preferences: value });
  });
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (!isTauri()) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("get_autostart_enabled");
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauri()) return enabled;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function getRuntimeState(): Promise<RuntimeState> {
  if (!isTauri()) return structuredClone(EMPTY_RUNTIME_STATE);
  const { invoke } = await import("@tauri-apps/api/core");
  return normalizeRuntimeState(await invoke("get_runtime_state"));
}

export async function updateRuntimeState(runtimeState: RuntimeState): Promise<void> {
  if (!isTauri()) return;
  return enqueueRuntimeWrite(async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("set_runtime_state", { runtimeState });
  });
}

export async function exportAppData(bundle: unknown): Promise<string | null> {
  if (!isTauri()) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  const path = await save({ defaultPath: `codex-cockpit-backup-${new Date().toISOString().slice(0, 10)}.json`, filters: [{ name: "Codex 驾驶舱 backup", extensions: ["json"] }] });
  if (!path) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("export_app_data", { path, bundle });
  return path;
}

export async function importAppData(): Promise<unknown | null> {
  if (!isTauri()) return null;
  const { open } = await import("@tauri-apps/plugin-dialog");
  const path = await open({ multiple: false, directory: false, filters: [{ name: "Codex 驾驶舱 backup", extensions: ["json"] }] });
  if (!path || Array.isArray(path)) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("import_app_data", { path });
}

export async function createAutomaticBackup(bundle: unknown): Promise<string | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("create_automatic_backup", { bundle });
}

export async function restoreLatestBackup(): Promise<unknown | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("restore_latest_backup");
}

export async function getAppDiagnostics(): Promise<AppDiagnostics> {
  if (!isTauri()) return { appVersion: "dev", platform: navigator.platform, configDirectory: "Browser preview", preferencesBackupAvailable: false, runtimeBackupAvailable: false };
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<AppDiagnostics>("get_app_diagnostics");
}

export async function sendDesktopNotification(title: string, body: string): Promise<boolean> {
  if (!isTauri()) return false;
  const { isPermissionGranted, requestPermission, sendNotification } = await import("@tauri-apps/plugin-notification");
  let allowed = await isPermissionGranted();
  if (!allowed) allowed = (await requestPermission()) === "granted";
  if (!allowed) return false;
  sendNotification({ title, body });
  return true;
}

export async function setClickThrough(locked: boolean): Promise<WidgetPreferences> {
  if (!isTauri()) return { ...defaultPreferences, locked };
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<WidgetPreferences>("set_widget_locked", { locked });
}

export async function setAlwaysOnTop(alwaysOnTop: boolean): Promise<WidgetPreferences> {
  if (!isTauri()) return { ...defaultPreferences, alwaysOnTop };
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<WidgetPreferences>("set_widget_always_on_top", { alwaysOnTop });
}

let widgetDrag: Promise<void> | null = null;

export interface CapsulePointerDrag {
  move: (dx: number, dy: number) => void;
  finish: () => void;
}

export function startCapsulePointerDrag(onError: () => void): CapsulePointerDrag {
  if (!isTauri() || widgetDrag) return { move() {}, finish() {} };
  ++widgetResizeIntent;
  let pending: { dx: number; dy: number } | null = null;
  let moving: Promise<void> | null = null;
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const started = invokeWidgetCommand("begin_widget_drag", { pointerDriven: true });
  widgetDrag = Promise.all([started, released])
    .then(async () => {
      try {
        await moving;
      } finally {
        const workArea = await readCurrentWorkArea();
        await invokeWidgetCommand("finish_widget_drag", { workArea });
        if (widgetAnchorWorkArea) widgetAnchorWorkArea = workArea;
      }
    })
    .catch(onError)
    .finally(() => { widgetDrag = null; });
  return {
    move(dx, dy) {
      pending = { dx, dy };
      // Keep only the latest displacement while AppKit applies a frame.
      moving ??= started.then(async () => {
        while (pending) {
          const position = pending;
          pending = null;
          await invokeWidgetCommand("move_widget_drag", position);
        }
      }).catch(() => { pending = null; }).finally(() => { moving = null; });
    },
    finish: release,
  };
}

export function startDragging(): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  if (widgetDrag) return widgetDrag;
  ++widgetResizeIntent;
  const drag = (async () => {
    await invokeWidgetCommand("begin_widget_drag");
    try {
      if (/^Mac/i.test(navigator.platform)) {
        // AppKit owns the native drag and can consume the WebView's mouseup.
        while (await invokeWidgetCommand<boolean>("is_widget_drag_button_pressed")) {
          await new Promise<void>(resolve => window.setTimeout(resolve, 24));
        }
      } else {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        const currentWindow = getCurrentWindow();
        let previous = await currentWindow.outerPosition();
        let stableTicks = 0;
        for (let attempts = 0; attempts < 25 && stableTicks < 3; attempts += 1) {
          await new Promise<void>(resolve => window.setTimeout(resolve, 80));
          const next = await currentWindow.outerPosition();
          const stable = Math.abs(next.x - previous.x) <= 1 && Math.abs(next.y - previous.y) <= 1;
          stableTicks = stable ? stableTicks + 1 : 0;
          previous = next;
        }
      }
    } finally {
      const workArea = await readCurrentWorkArea();
      await invokeWidgetCommand("finish_widget_drag", { workArea });
      if (widgetAnchorWorkArea) widgetAnchorWorkArea = workArea;
    }
  })();
  widgetDrag = drag.finally(() => { widgetDrag = null; });
  return widgetDrag;
}

export function syncCompactWidgetSize(compactLayout: WindowCompactLayout, compactWidth?: number, compactHeight?: number): Promise<void> {
  return applyWidgetLayout(false, compactLayout, undefined, compactWidth, compactHeight, false);
}

export function setWidgetExpanded(expanded: boolean, compactLayout: WindowCompactLayout = "float", contentHeight?: number, compactWidth?: number, compactHeight?: number): Promise<void> {
  return applyWidgetLayout(expanded, compactLayout, contentHeight, compactWidth, compactHeight, true);
}

function applyWidgetLayout(expanded: boolean, compactLayout: WindowCompactLayout, contentHeight: number | undefined, compactWidth: number | undefined, compactHeight: number | undefined, transition: boolean): Promise<void> {
  if (!isTauri() || controlCenterOwnsWindow) return Promise.resolve();
  const intent = ++widgetIntent;
  ++widgetResizeIntent;
  const next = (async () => {
    await Promise.resolve();
    // Quota updates can resize a compact capsule while it is being moved.
    // Keep the native frame stable until the drag has settled on its display.
    if (widgetDrag) await widgetDrag.catch(() => undefined);
    if (intent !== widgetIntent) return;
    if (!expanded) {
      const sizePatch = {
        ...(Number.isFinite(compactWidth) && (compactWidth ?? 0) > 0 ? { compactWidth } : {}),
        ...(Number.isFinite(compactHeight) && (compactHeight ?? 0) > 0 ? { compactHeight } : {}),
      };
      try {
        if (transition && usesWidgetMorph()) {
          const geometry = await invokeWidgetCommand<WidgetMorphGeometry | null>("collapse_widget", {
            compactLayout, preview: true,
            ...sizePatch,
          });
          if (intent !== widgetIntent) return;
          await animateWidgetMorph(geometry, false);
          if (intent !== widgetIntent) return;
        }
        const geometry = await invokeWidgetCommand<WidgetMorphGeometry | null>("collapse_widget", {
          compactLayout,
          ...(usesWidgetMorph() ? { compositorMotion: true } : {}),
          ...sizePatch,
        });
        const coverTicket = geometry?.coverTicket;
        if (coverTicket != null) {
          // The caller mounts the capsule after this transition resolves.
          void waitForSurfacePaint().then(() => invokeWidgetCommand("release_widget_cover", { coverTicket })).catch(() => undefined);
        }
      } finally {
        if (intent === widgetIntent) widgetAnchorWorkArea = null;
      }
      return;
    }
    const workArea = widgetAnchorWorkArea ?? await readCurrentWorkArea();
    if (intent !== widgetIntent) return;
    widgetAnchorWorkArea = workArea;
    const measuredContentHeight = Number.isFinite(contentHeight) && (contentHeight ?? 0) > 0 ? contentHeight : undefined;
    const geometry = await invokeWidgetCommand<WidgetMorphGeometry | null>("expand_widget", {
      workArea: widgetAnchorWorkArea,
      compactLayout,
      ...(usesWidgetMorph() ? { compositorMotion: true } : {}),
      ...(measuredContentHeight === undefined ? {} : { contentHeight: measuredContentHeight }),
    });
    const coverTicket = geometry?.coverTicket;
    let coverRelease: Promise<void> | undefined;
    const releaseCover = coverTicket == null ? undefined : () => {
      coverRelease ??= invokeWidgetCommand<void>("release_widget_cover", { coverTicket }).catch(() => undefined);
      return coverRelease;
    };
    try {
      if (intent === widgetIntent && usesWidgetMorph()) {
        if (releaseCover) await animateWidgetMorph(geometry, true, releaseCover);
        else await animateWidgetMorph(geometry, true);
      }
    } finally {
      // Release a captured frame on a superseded transition or renderer failure.
      await releaseCover?.();
    }
  })();
  // Native animation cancels its predecessor. Other geometry operations can
  // still await the latest transition without serializing hover reversals.
  const settled = next.catch((error) => {
    // Never let an old failure clear a newer transition's surface.
    if (intent === widgetIntent) clearWidgetMorph();
    throw error;
  });
  widgetTransition = settled.catch(() => undefined);
  return settled;
}

export function resizeWidgetToContent(contentHeight: number, keepTop = false): Promise<void> {
  if (!isTauri() || controlCenterOwnsWindow || !Number.isFinite(contentHeight) || contentHeight <= 0) return Promise.resolve();
  const intent = widgetResizeIntent;
  return enqueueWidgetTransition(async () => {
    if (intent !== widgetResizeIntent) return;
    const { invoke } = await import("@tauri-apps/api/core");
    if (widgetDrag) await widgetDrag.catch(() => undefined);
    const workArea = widgetAnchorWorkArea ?? await readCurrentWorkArea();
    if (intent !== widgetResizeIntent) return;
    await invoke("resize_expanded_widget", { contentHeight, workArea, ...(keepTop ? { keepTop } : {}), ...(usesWidgetMorph() ? { compositorMotion: true } : {}) });
  });
}

export function openControlCenterWindow(): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  controlCenterOwnsWindow = true;
  const intent = ++widgetIntent;
  ++widgetResizeIntent;
  return enqueueWidgetTransition(async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    const workArea = widgetAnchorWorkArea ?? await readCurrentWorkArea();
    if (intent !== widgetIntent) return;
    await invoke("open_control_center", { workArea });
  }).catch(async (error) => {
    if (intent === widgetIntent) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("close_control_center").catch(() => undefined);
      controlCenterOwnsWindow = false;
    }
    throw error;
  });
}

export function setControlCenterCalendarOpen(open: boolean): Promise<void> {
  if (!isTauri() || !controlCenterOwnsWindow) return Promise.resolve();
  const intent = widgetIntent;
  return enqueueWidgetTransition(async () => {
    if (intent !== widgetIntent || !controlCenterOwnsWindow) return;
    const { invoke } = await import("@tauri-apps/api/core");
    const workArea = widgetAnchorWorkArea ?? await readCurrentWorkArea();
    if (intent !== widgetIntent || !controlCenterOwnsWindow) return;
    await invoke("set_control_center_calendar_open", { open, workArea });
  });
}

export function closeControlCenterWindow(): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  return enqueueWidgetTransition(async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("close_control_center");
    controlCenterOwnsWindow = false;
    ++widgetIntent;
    ++widgetResizeIntent;
  });
}

export async function listenDesktopEvents(handlers: {
  onPreferences: (value: WidgetPreferences) => void;
  onRefresh: (manual: boolean) => void;
  onUpdate: () => void;
  onControlCenter?: (page: "usage" | "settings") => void;
  onBackgroundSnapshots: (value: ProviderSnapshot[]) => void;
  onWidgetCorner?: (corner: CapsuleCorner) => void;
  onPreviewExpand?: () => void;
}): Promise<() => void> {
  if (!isTauri()) return () => undefined;
  const { listen } = await import("@tauri-apps/api/event");
  const unlisteners: Array<() => void> = [];
  try {
    unlisteners.push(await listen<WidgetPreferences>("preferences-changed", (event) => handlers.onPreferences(event.payload)));
    unlisteners.push(await listen<ProviderSnapshot[]>("background-snapshots-updated", (event) => handlers.onBackgroundSnapshots(event.payload)));
    unlisteners.push(await listen<boolean | null>("refresh-requested", (event) => handlers.onRefresh(event.payload === true)));
    unlisteners.push(await listen("update-check-requested", handlers.onUpdate));
    if (handlers.onControlCenter) {
      unlisteners.push(await listen<string>("control-center-requested", ({ payload }) => {
        if (payload === "usage" || payload === "settings") handlers.onControlCenter?.(payload);
      }));
    }
    if (handlers.onWidgetCorner) {
      unlisteners.push(await listen<string>("widget-corner-changed", (event) => handlers.onWidgetCorner?.(normalizeCapsuleCorner(event.payload))));
    }
    if (handlers.onPreviewExpand) {
      unlisteners.push(await listen("preview-expand", () => handlers.onPreviewExpand?.()));
    }
  } catch (error) {
    for (const unlisten of [...unlisteners].reverse()) unlisten();
    throw error;
  }
  return () => { for (const unlisten of [...unlisteners].reverse()) unlisten(); };
}
