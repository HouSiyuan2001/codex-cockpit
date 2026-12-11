import { menuBarQuotas } from "./lib/menuBarQuota";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from "react";
import { setAppIconTheme } from "./lib/appIcon";
import { useSharedDailyPlan } from "./hooks/useSharedDailyPlan";
import { useClaudeQuota, useSharedClaudeQuota } from "./hooks/useClaudeUsage";
import { useGeminiQuota } from "./hooks/useGeminiQuota";
import { buildClaudeCockpitView, mayUseSharedClaudeQuota } from "./lib/claudeCockpit";
import { buildGeminiCockpitView, effectiveCockpitMode, enabledProviderFlags, geminiFiveHourUsedPercent, resolveCapsuleLayout } from "./lib/geminiCockpit";
import { allocateSharedPlan, sharedRecommendation } from "./lib/sharedDailyPlan";
import { closeControlCenterWindow, loginClaudeCode } from "./lib/bridge";
import { buildDailyPersonCosts } from "./lib/dailyPersonCosts";
import { buildWeeklyPersonCosts } from "./lib/weeklyPersonCosts";
import { useSharedProviderUsage } from "./hooks/useSharedProviderUsage";
import { mergeSyncedComfortFeedback } from "./lib/comfortSync";
import { getSyncedComfortFeedback } from "./lib/usageSyncBridge";
import { activeManualResetRisk, getPersonPlan, savePersonPlan, planPreferences, planDateKey, type PersonPlan } from "./lib/personPlanSync";
import { QuotaCard, QuotaIsland, QuotaOrb } from "./components/QuotaCard";
import { useTaskPetActivity } from "./lib/useTaskPetActivity";
import { TaskPetPreview } from "./components/TaskPetPreview";
import { isCodexPlus, fiveHourRemaining, fiveHourWindow } from "./lib/plusQuota";
import { ControlCenter, type ControlCenterPage } from "./components/ControlCenter";
import { InlineUpdate } from "./components/InlineUpdate";
import { EMPTY_UPDATE_STATE } from "./components/UpdatePanel";
import type { UpdateViewState } from "./components/UpdatePanel";
import { createAutomaticBackup, exportAppData, fetchCodexResetForecast, fetchSnapshots, getAppDiagnostics, getAutostartEnabled, getPreferences, getRuntimeState, getVolcengineDiagnostics, getWidgetCorner, importAppData, isTauri, listenDesktopEvents, openControlCenterWindow, openExternalUrl, reconnectVolcengine, reportPreviewMetrics, resizeWidgetToContent, restoreLatestBackup, sendDesktopNotification, updateMenuBarQuotas, setAlwaysOnTop, setAutostartEnabled, setWidgetExpanded, syncCompactWidgetSize, startCapsulePointerDrag, startDragging, updatePreferences, updateRuntimeState } from "./lib/bridge";
import { checkForAppUpdate, discardAppUpdate, downloadAppUpdate, installAppUpdate, openReleasePage } from "./lib/appUpdate";
import type { AppUpdateInfo } from "./lib/appUpdate";
import { copy, nextLanguage, normalizeLanguage } from "./lib/i18n";
import { normalizeProviderOrder } from "./lib/providers";
import { prepareSurfaceCrossfade, waitForSurfacePaint } from "./lib/windowTransition";
import { clearWidgetMorph, usesWidgetMorph } from "./lib/widgetMorph";
import { detectRecentCodexReset, isRecentCodexReset } from "./lib/resetDetection";
import type { RecentCodexReset } from "./lib/resetDetection";
import { trackedQuotaWindows } from "./lib/quotaPace";
import { estimateCarryInPercent, upsertDailyRecommendation, type DailyRecommendation } from "./lib/dynamicQuota";
import { calibratePersonalUsage } from "./lib/personalUsageModel";
import { buildTodayQuotaAdvice, dailyUsageRatio } from "./lib/todayQuota";
import { buildOfficialDailyUsageHistory, compactOfficialQuotaHistory } from "./lib/officialUsage";
import { mergeSnapshots } from "./lib/snapshots";
import { canSendNotification, EMPTY_RUNTIME_STATE, isQuietHour, normalizeRuntimeState, recordSnapshotActivity } from "./lib/activity";
import { DEFAULT_WIDGET_PREFERENCES, effectiveCompactLayout, effectiveStayExpanded, normalizeWidgetPreferences } from "./lib/preferences";
import { resolveAppearanceMode, systemPrefersDark } from "./lib/appearance";
import { appendComfortFeedback, appendComfortPromptedDate, buildComfortPrompt, createComfortFeedbackRecord, getPersonComfortPromptTarget, nextComfortReminderAt, personalizeComfortCurve } from "./lib/comfortFeedback";
import { buildPersonQuotaAllocation } from "./lib/personQuotaAllocation";
import { allocationForFeedback, backfillPersonAllocations } from "./lib/personComfort";
import { buildTokenComfortSnapshot } from "./lib/tokenComfort";
import { useComfortUsage } from "./lib/useComfortUsage";
import { loadStartupState } from "./lib/startup";
import { measureSurfaceHeight } from "./lib/windowMetrics";
import { localDateKey } from "./lib/usageDay";
import { CODEX_RESETS_URL } from "./lib/externalLinks";
import { useWebsiteResetProbability } from "./lib/useWebsiteResetProbability";
import { activeResetWatch } from "./lib/resetWatch";
import { buildMidnightQuotaPlan } from "./lib/midnightQuotaPlan";
import type { AppDiagnostics, CapsuleCorner, ComfortCode, ComfortPrompt, ProviderId, ProviderSnapshot, ResetForecast, RuntimeState, VolcengineDiagnostics, WidgetPreferences } from "./types";

const DEFAULT_PREFS = DEFAULT_WIDGET_PREFERENCES;

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

// The pet row overlaps the existing 4px window inset.
const PET_OVERHANG = 45;
const PET_WIDTH = 45;
const PET_GAP = 3;

function expandedSurfaceHeight(card: HTMLElement): number | undefined {
  const height = measureSurfaceHeight(card);
  return height === undefined ? undefined : height + (card.parentElement?.classList.contains("capsule-pet-preview") ? PET_OVERHANG : 0);
}

function measureExpandedContentHeight(): number | undefined {
  const card = document.querySelector<HTMLElement>(".quota-card");
  return card ? expandedSurfaceHeight(card) : undefined;
}

function setWidgetSurfaceSizing(active: boolean): void {
  if (active) {
    if (usesWidgetMorph() && !document.documentElement.dataset.widgetMorphPreparing
      && document.querySelector(":is(#root, #root > .capsule-pet-preview) > :is(.quota-orb, .quota-island)")) prepareSurfaceCrossfade();
    document.documentElement.dataset.widgetResizing = "true";
  }
  else {
    clearWidgetMorph();
    delete document.documentElement.dataset.widgetResizing;
    delete document.documentElement.dataset.widgetCollapsing;
  }
}

export default function App() {
  const [snapshots, setSnapshots] = useState<ProviderSnapshot[]>([]);
  const [recentCodexReset, setRecentCodexReset] = useState<RecentCodexReset | null>(null);
  const [codexResetForecast, setCodexResetForecast] = useState<ResetForecast | null>(null);
  const [historyResetForecast, setHistoryResetForecast] = useState<ResetForecast | null>(null);
  const [preferences, setPreferences] = useState(DEFAULT_PREFS);
  const [activeIndex, setActiveIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [compact, setCompact] = useState(() => new URLSearchParams(window.location.search).get("expanded") !== "1");
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const [consumingProviders, setConsumingProviders] = useState<Set<string>>(() => new Set());
  const [claudeLogin, setClaudeLogin] = useState({ pending: false, error: null as string | null });
  const [operationError, setOperationError] = useState<string | null>(null);
  const [updateState, setUpdateState] = useState<UpdateViewState>(EMPTY_UPDATE_STATE);
  const [updateOpen, setUpdateOpen] = useState(false);
  const inlineUpdate = useRef(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<VolcengineDiagnostics | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [controlOpen, setControlOpen] = useState(false);
  const [controlPage, setControlPage] = useState<ControlCenterPage>("usage");
  const [runtimeState, setRuntimeState] = useState<RuntimeState>(EMPTY_RUNTIME_STATE);
  const [startupReady, setStartupReady] = useState(false);
  const [comfortPrompt, setComfortPrompt] = useState<ComfortPrompt | null>(null);
  const [comfortSaving, setComfortSaving] = useState(false);
  const [comfortSaveError, setComfortSaveError] = useState<string | null>(null);
  const [comfortSyncError, setComfortSyncError] = useState(false);
  const comfortSaveBusy = useRef(false);
  const { data: comfortUsage, error: comfortUsageError, refresh: refreshComfortUsage, quotaHistory } = useComfortUsage(startupReady);
  const comfortPersonId = runtimeState.comfortPersonId === undefined ? comfortUsage?.localGroupId ?? null : runtimeState.comfortPersonId;
  const comfortPerson = comfortUsage?.groups.find(group => group.id === comfortPersonId);
  const [appDiagnostics, setAppDiagnostics] = useState<AppDiagnostics | null>(null);
  const [autostartEnabled, setAutostartState] = useState(false);
  const [capsuleCorner, setCapsuleCorner] = useState<CapsuleCorner>("right-bottom");
  const [systemDark, setSystemDark] = useState(systemPrefersDark);
  const [usageDay, setUsageDay] = useState(() => localDateKey(new Date()));
  const [planningNow, setPlanningNow] = useState(() => new Date());
  const failures = useRef(0);
  const snapshotsRef = useRef<ProviderSnapshot[]>([]);
  const previousMetric = useRef(new Map<string, number>());
  const consumptionTimers = useRef(new Map<string, number>());
  const collapseTimer = useRef<number | null>(null);
  const controlOpenRef = useRef(false);
  const sliderInteracting = useRef(false);
  const sliderOutsideCard = useRef(false);
  const widgetTransitioning = useRef(false);
  const hoverSequence = useRef(0);
  const hoverTargetExpanded = useRef(false);
  const updateSequence = useRef(0);
  const refreshSequence = useRef(0);
  const runtimeStateRef = useRef<RuntimeState>(EMPTY_RUNTIME_STATE);
  const comfortPromptRef = useRef<ComfortPrompt | null>(null);
  const autoExpandedComfortPrompt = useRef<string | null>(null);
  const preferencesRef = useRef<WidgetPreferences>(DEFAULT_PREFS);
  const confirmedPreferencesRef = useRef<WidgetPreferences>(DEFAULT_PREFS);
  const preferenceSaveSequence = useRef(0);
  const planEditSequence = useRef(0);
  const planSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const language = normalizeLanguage(preferences.language);
  const t = copy[language];
  const providerFlags = enabledProviderFlags(preferences);
  const activeCockpitMode = effectiveCockpitMode(preferences);
  const claudeActive = startupReady && providerFlags.claude;
  const geminiActive = startupReady && providerFlags.gemini;
  const { quota: claudeQuota, refresh: refreshClaudeQuota } = useClaudeQuota(claudeActive);
  const claudeShared = useSharedClaudeQuota(claudeActive && mayUseSharedClaudeQuota(claudeQuota));
  const refreshSharedClaudeQuota = claudeShared.refresh;
  const refreshUsageAndSharedClaude = useCallback(() => {
    refreshSharedClaudeQuota();
    return refreshComfortUsage();
  }, [refreshComfortUsage, refreshSharedClaudeQuota]);
  const claudeView = useMemo(() => buildClaudeCockpitView(claudeQuota, planningNow, claudeShared.snapshot), [claudeQuota, planningNow, claudeShared.snapshot]);
  const { quota: geminiQuota, refresh: refreshGeminiQuota } = useGeminiQuota(geminiActive);
  const handleClaudeLogin = useCallback(async () => {
    setClaudeLogin({ pending: true, error: null });
    try {
      await loginClaudeCode();
      refreshClaudeQuota(true);
      setClaudeLogin({ pending: false, error: null });
    } catch (error) {
      setClaudeLogin({ pending: false, error: String(error) });
    }
  }, [refreshClaudeQuota]);
  const claudeQuotaSource = claudeView.usingSharedQuota ? claudeShared.snapshot?.quota : claudeQuota;
  const claudeFiveHourResetAt = claudeQuotaSource?.fiveHour?.resetsAt;
  const claudeWeeklyResetAt = claudeQuotaSource?.sevenDay?.resetsAt;
  const geminiFiveHourResetAt = geminiQuota?.gemini?.fiveHour?.resetsAt;
  const geminiWeeklyResetAt = geminiQuota?.gemini?.weekly?.resetsAt;
  const geminiSharedFiveHourResetAt = geminiQuota?.claudeGpt?.fiveHour?.resetsAt;
  const geminiSharedWeeklyResetAt = geminiQuota?.claudeGpt?.weekly?.resetsAt;
  const resolvedAppearance = resolveAppearanceMode(preferences.appearanceMode, systemDark);
  const codexDailyUsageHistory = useMemo(() => {
    const now = new Date();
    return buildOfficialDailyUsageHistory([...runtimeState.history, ...(runtimeState.officialQuotaHistory ?? []), ...(quotaHistory ?? [])], snapshots.find((item) => item.provider === "codex") ?? null, now);
  }, [runtimeState.history, runtimeState.officialQuotaHistory, snapshots, usageDay, quotaHistory]);
  const codexDailyUsage = useMemo(
    () => codexDailyUsageHistory.find((item) => item.localDate === usageDay) ?? null,
    [codexDailyUsageHistory, usageDay],
  );

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystemDark(query.matches);
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.appearance = resolvedAppearance;
    void setAppIconTheme(resolvedAppearance).catch(() => undefined);
  }, [resolvedAppearance]);

  useEffect(() => {
    document.documentElement.style.setProperty("--ui-font-scale", String(preferences.fontScale));
  }, [preferences.fontScale]);

  useEffect(() => {
    document.documentElement.dataset.fontFamily = preferences.fontFamily;
  }, [preferences.fontFamily]);

  useEffect(() => {
    document.documentElement.dataset.backgroundBlur = String(preferences.backgroundBlur);
  }, [preferences.backgroundBlur]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPlanningNow(new Date());
      const next = localDateKey(new Date());
      setUsageDay((current) => current === next ? current : next);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!claudeActive) return;
    const now = Date.now();
    const delays = [...new Set([claudeFiveHourResetAt, claudeWeeklyResetAt])]
      .map(value => Date.parse(value ?? "") - now).filter(value => value > 0 && value <= 7 * 86_400_000);
    const timers = delays.map(delay => window.setTimeout(() => {
      setPlanningNow(new Date());
      refreshClaudeQuota(true);
      refreshSharedClaudeQuota();
    }, delay + 500));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [claudeActive, claudeFiveHourResetAt, claudeWeeklyResetAt, refreshClaudeQuota, refreshSharedClaudeQuota]);

  useEffect(() => {
    if (!geminiActive) return;
    const now = Date.now();
    const delays = [...new Set([geminiFiveHourResetAt, geminiWeeklyResetAt, geminiSharedFiveHourResetAt, geminiSharedWeeklyResetAt])]
      .map(value => Date.parse(value ?? "") - now).filter(value => value > 0 && value <= 7 * 86_400_000);
    const timers = delays.map(delay => window.setTimeout(() => {
      setPlanningNow(new Date());
      refreshGeminiQuota();
    }, delay + 500));
    return () => timers.forEach(timer => window.clearTimeout(timer));
  }, [geminiActive, geminiFiveHourResetAt, geminiWeeklyResetAt, geminiSharedFiveHourResetAt, geminiSharedWeeklyResetAt, refreshGeminiQuota]);

  const commitRuntimeState = useCallback((next: RuntimeState) => {
    runtimeStateRef.current = next;
    setRuntimeState(next);
    void updateRuntimeState(next).catch(() => setOperationError("Activity history could not be saved."));
  }, []);

  useEffect(() => {
    if (!startupReady || !quotaHistory?.length) return;
    const current = runtimeStateRef.current;
    const compact = compactOfficialQuotaHistory([...(current.officialQuotaHistory ?? []), ...current.history, ...quotaHistory]);
    if (JSON.stringify(compact) !== JSON.stringify(current.officialQuotaHistory ?? [])) {
      commitRuntimeState({ ...current, officialQuotaHistory: compact });
    }
  }, [startupReady, quotaHistory, commitRuntimeState]);

  useEffect(() => {
    if (!startupReady) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || comfortSaveBusy.current) return;
      pending = true;
      try {
        const remote = await getSyncedComfortFeedback();
        if (!active || comfortSaveBusy.current) return;
        setComfortSyncError(false);
        const current = runtimeStateRef.current;
        const merged = mergeSyncedComfortFeedback(current.comfortFeedback, remote);
        if (merged) commitRuntimeState({ ...current, comfortFeedback: merged });
      } catch {
        if (active) setComfortSyncError(true); // Never clear local feedback.
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    const onSync = () => void refresh();
    window.addEventListener("comfort-sync-updated", onSync);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("comfort-sync-updated", onSync); };
  }, [startupReady, commitRuntimeState]);

  const syncComfortPrompt = useCallback((now = new Date()) => {
    if (!startupReady || !preferencesRef.current.comfortReminderEnabled || comfortSaveBusy.current) return;
    if (!providerFlags.codex || !comfortPerson || !comfortUsage) {
      comfortPromptRef.current = null;
      setComfortPrompt(null);
      return;
    }
    if (activeCockpitMode !== "codex" && activeCockpitMode !== "ai") return;
    const currentPrompt = comfortPromptRef.current?.personId === comfortPerson.id ? comfortPromptRef.current : null;
    const target = currentPrompt
      ? { localDate: currentPrompt.localDate, isCatchUp: currentPrompt.isCatchUp }
      : getPersonComfortPromptTarget(comfortPerson.id, now, runtimeStateRef.current.comfortFeedback, runtimeStateRef.current.comfortPromptedDates);
    if (!target) {
      comfortPromptRef.current = null;
      setComfortPrompt(null);
      return;
    }
    const officialUsage = codexDailyUsageHistory.find((item) => item.localDate === target.localDate) ?? null;
    const total = buildComfortPrompt(target, officialUsage, runtimeStateRef.current.dailyUsage);
    const nextPrompt = { ...total, personId: comfortPerson.id, personName: comfortPerson.name, quotaAllocation: buildPersonQuotaAllocation(comfortUsage, comfortPerson.id, target.localDate, total, now), tokenSnapshot: buildTokenComfortSnapshot(comfortUsage, comfortPerson.id, target.localDate, now) };
    if (currentPrompt) {
      if (currentPrompt.localDate === target.localDate) {
        comfortPromptRef.current = nextPrompt;
        setComfortPrompt((current) => current ? { ...current, ...nextPrompt } : nextPrompt);
      }
      return;
    }
    comfortPromptRef.current = nextPrompt;
    setComfortPrompt(nextPrompt);
    const nextRuntimeState = {
      ...runtimeStateRef.current,
      comfortPromptedDates: appendComfortPromptedDate(runtimeStateRef.current.comfortPromptedDates, target.localDate, comfortPerson.id),
    };
    commitRuntimeState(nextRuntimeState);
  }, [activeCockpitMode, codexDailyUsageHistory, commitRuntimeState, startupReady, comfortPerson, comfortUsage, providerFlags.codex]);

  useEffect(() => {
    if (!startupReady || !comfortUsage || comfortSaveBusy.current) return;
    const current = runtimeStateRef.current;
    const migrated = backfillPersonAllocations(current.comfortFeedback, comfortUsage, codexDailyUsageHistory, current.dailyUsage);
    if (migrated) commitRuntimeState({ ...current, comfortFeedback: migrated });
  }, [startupReady, comfortUsage, codexDailyUsageHistory, commitRuntimeState]);

  useEffect(() => {
    if (!startupReady) return;
    if (!preferences.comfortReminderEnabled) {
      comfortPromptRef.current = null;
      setComfortPrompt(null);
      return;
    }
    let timer: number;
    const scheduleReminder = () => {
      syncComfortPrompt();
      const delay = Math.max(1_000, nextComfortReminderAt().getTime() - Date.now() + 100);
      timer = window.setTimeout(scheduleReminder, delay);
    };
    scheduleReminder();
    return () => window.clearTimeout(timer);
  }, [preferences.comfortReminderEnabled, runtimeState.comfortFeedback, startupReady, syncComfortPrompt]);

  const saveComfortFeedback = useCallback(async (localDate: string, comfort: ComfortCode, personId: string | null, refreshSnapshot = false) => {
    if (comfortSaveBusy.current) return;
    const existing = runtimeStateRef.current.comfortFeedback.find(item => item.localDate === localDate && (item.personId ?? null) === personId);
    if (!personId && !existing) return;
    comfortSaveBusy.current = true;
    setComfortSaving(true);
    setComfortSaveError(null);
    try {
      let data = comfortUsage;
      if (personId && (!existing || refreshSnapshot)) {
        try { data = await refreshComfortUsage(); }
        catch {
          if (refreshSnapshot) {
            setComfortSaveError(language === "en" ? "Refresh failed. The saved allocation is unchanged." : "刷新失败，已保留原来的分摊记录。");
            return;
          }
          data = data ? { ...data, status: "partial", devices: data.devices.map(device => ({ ...device, collectionPartial: true })) } : null;
        }
      }
      const person = data?.groups.find(group => group.id === personId);
      const now = new Date();
      const official = codexDailyUsageHistory.find(item => item.localDate === localDate) ?? null;
      const total = buildComfortPrompt({ localDate, isCatchUp: true }, official, runtimeStateRef.current.dailyUsage);
      // Historical shared quota may no longer be available from the provider.
      // Preserve the original captured total as a fallback, never an allocated view.
      const savedTotal = existing?.observedUsedPercent != null ? existing : existing?.quotaAllocation?.totalUsedPercent != null ? {
        ...existing,
        observedUsedPercent: existing.quotaAllocation.totalUsedPercent,
        usageCoverage: existing.quotaAllocation.coverage,
        usageObservedAt: existing.usageObservedAt ?? existing.quotaAllocation.observedAt,
      } : existing;
      const capturedTotal = total.observedUsedPercent !== null ? total : savedTotal ?? total;
      const quotaAllocation = personId && data ? buildPersonQuotaAllocation(data, personId, localDate, capturedTotal, now) : null;
      if (refreshSnapshot && (!quotaAllocation || quotaAllocation.coverage === "unavailable")) {
        setComfortSaveError(language === "en" ? "Not enough cost data. The saved allocation is unchanged." : "金额数据不足，已保留原来的分摊记录。");
        return;
      }
      const prompt = { ...total, personId, personName: person?.name ?? existing?.personName ?? null, quotaAllocation, tokenSnapshot: personId && data ? buildTokenComfortSnapshot(data, personId, localDate, now) : null };
      const feedback = existing ? { ...existing, comfort, observedAt: refreshSnapshot ? existing.observedAt : now.toISOString(), quotaAllocation: refreshSnapshot ? quotaAllocation : allocationForFeedback(existing, data, codexDailyUsageHistory, runtimeStateRef.current.dailyUsage, now), ...(refreshSnapshot ? { tokenSnapshot: prompt.tokenSnapshot, observedUsedPercent: capturedTotal.observedUsedPercent, usageObservedAt: capturedTotal.usageObservedAt, usageCoverage: capturedTotal.usageCoverage, usageSource: capturedTotal.usageSource } : {}) } : createComfortFeedbackRecord(prompt, comfort, now);
      const next = { ...runtimeStateRef.current, comfortFeedback: appendComfortFeedback(runtimeStateRef.current.comfortFeedback, { ...feedback, updatedAt: now.toISOString() }) };
      runtimeStateRef.current = next;
      setRuntimeState(next);
      await updateRuntimeState(next);
      if (comfortPromptRef.current?.localDate === localDate && (comfortPromptRef.current.personId ?? null) === personId) {
        comfortPromptRef.current = null;
        setComfortPrompt(null);
      }
    } catch {
      setComfortSaveError(language === "en" ? "This feedback has not been saved to disk. Please retry." : "这条体验尚未写入磁盘，请重试保存。");
    } finally { comfortSaveBusy.current = false; setComfortSaving(false); }
  }, [comfortUsage, refreshComfortUsage, codexDailyUsageHistory, language]);

  const handleComfortSelect = useCallback((comfort: ComfortCode) => {
    const prompt = comfortPromptRef.current;
    if (prompt) void saveComfortFeedback(prompt.localDate, comfort, prompt.personId ?? null);
  }, [saveComfortFeedback]);
  const handleComfortHistoryChange = useCallback((localDate: string, comfort: ComfortCode) => { void saveComfortFeedback(localDate, comfort, comfortPersonId); }, [saveComfortFeedback, comfortPersonId]);
  const handleComfortPersonChange = useCallback((personId: string | null) => {
    if (comfortSaveBusy.current) return;
    comfortPromptRef.current = null;
    setComfortPrompt(null);
    setComfortSaveError(null);
    commitRuntimeState({ ...runtimeStateRef.current, comfortPersonId: personId });
  }, [commitRuntimeState]);
  const handleComfortSnapshotRefresh = useCallback((localDate: string) => {
    const existing = runtimeStateRef.current.comfortFeedback.find(item => item.localDate === localDate && (item.personId ?? null) === comfortPersonId);
    if (existing) void saveComfortFeedback(localDate, existing.comfort, comfortPersonId, true);
  }, [saveComfortFeedback, comfortPersonId]);

  const startUpdateDownload = useCallback(async (info: AppUpdateInfo, reveal = false) => {
    const sequence = ++updateSequence.current;
    if (reveal && !inlineUpdate.current) setUpdateOpen(true);
    setUpdateState({ phase: "downloading", info, progress: null, error: null });
    try {
      await downloadAppUpdate((progress) => {
        if (updateSequence.current === sequence) {
          setUpdateState({ phase: "downloading", info, progress, error: null });
        }
      });
      if (updateSequence.current === sequence) {
        setUpdateState({ phase: "ready", info, progress: { downloadedBytes: 0, totalBytes: 0, percent: 100 }, error: null });
        if ((reveal || preferencesRef.current.automaticUpdates) && !inlineUpdate.current) setUpdateOpen(true);
      }
    } catch (error) {
      if (updateSequence.current !== sequence) return;
      setUpdateState({ phase: "error", info, progress: null, error: errorMessage(error, t.updateFailed) });
      if (reveal || preferencesRef.current.automaticUpdates) setOperationError(t.updateFailed);
      if (reveal && !inlineUpdate.current) setUpdateOpen(true);
    }
  }, [t.updateFailed]);

  const checkUpdate = useCallback((manual = false, inSettings = false) => {
    if (!manual && !preferencesRef.current.automaticUpdates) return;
    if (manual) inlineUpdate.current = inSettings;
    if (["downloading", "installing"].includes(updateState.phase) ||
        (!manual && ["available", "ready"].includes(updateState.phase) && updateState.info?.channel === preferences.updateChannel)) {
      if (manual) {
        setDiagnosticsOpen(false);
        if (!inlineUpdate.current) setUpdateOpen(true);
      }
      return;
    }
    const sequence = ++updateSequence.current;
    if (manual) {
      setDiagnosticsOpen(false);
      if (!inlineUpdate.current) setUpdateOpen(true);
      setUpdateState({ phase: "checking", info: null, progress: null, error: null });
    }
    setOperationError(null);
    void checkForAppUpdate(preferences.updateChannel).then(async (info) => {
      if (updateSequence.current !== sequence) return;
      if (!manual && !preferencesRef.current.automaticUpdates) {
        if (info) await discardAppUpdate();
        return;
      }
      if (!info) {
        setUpdateState({ phase: manual ? "current" : "idle", info: null, progress: null, error: null });
        return;
      }
      if (!manual && preferences.skippedUpdateVersion === info.version) {
        await discardAppUpdate();
        if (updateSequence.current === sequence) setUpdateState(EMPTY_UPDATE_STATE);
        return;
      }
      if (!info.automaticInstall || manual) {
        setUpdateState({ phase: "available", info, progress: null, error: null });
        if (!manual && !inlineUpdate.current) setUpdateOpen(true);
        return;
      }
      await startUpdateDownload(info);
    }).catch((error) => {
      if (updateSequence.current !== sequence || (!manual && !preferencesRef.current.automaticUpdates)) return;
      setUpdateState({ phase: "error", info: null, progress: null, error: errorMessage(error, t.updateFailed) });
      setOperationError(t.updateFailed);
      if (manual && !inlineUpdate.current) setUpdateOpen(true);
    });
  }, [preferences.skippedUpdateVersion, preferences.updateChannel, startUpdateDownload, t.updateFailed, updateState.info?.channel, updateState.phase]);

  const refresh = useCallback(async (force = false, suppliedValues?: ProviderSnapshot[]) => {
    const sequence = ++refreshSequence.current;
    try {
      const [values, forecast] = await Promise.all([
        suppliedValues ? Promise.resolve(suppliedValues) : fetchSnapshots(force),
        fetchCodexResetForecast().catch(() => null),
      ]);
      if (refreshSequence.current !== sequence) return;
      setCodexResetForecast(forecast);
      if ((forecast?.historySampleCount ?? 0) >= 2) setHistoryResetForecast(forecast);
      const hasFailure = values.some((item) => item.status !== "ok");
      if (hasFailure) failures.current += 1;
      else failures.current = 0;
      for (const item of values) {
        const percentWindows = trackedQuotaWindows(item);
        const nextMetric = percentWindows.length > 0
          ? percentWindows.reduce((total, value) => total + value.window.remainingPercent, 0)
          : item.balanceRemaining ?? undefined;
        const previous = previousMetric.current.get(item.provider);
        if (nextMetric !== undefined && previous !== undefined && nextMetric < previous) {
          setConsumingProviders((current) => new Set(current).add(item.provider));
          const oldTimer = consumptionTimers.current.get(item.provider);
          if (oldTimer !== undefined) window.clearTimeout(oldTimer);
          const timer = window.setTimeout(() => {
            setConsumingProviders((current) => { const next = new Set(current); next.delete(item.provider); return next; });
            consumptionTimers.current.delete(item.provider);
          }, 5 * 60_000);
          consumptionTimers.current.set(item.provider, timer);
        }
        if (nextMetric !== undefined) previousMetric.current.set(item.provider, nextMetric);
      }
      const now = new Date();
      let detectedReset: RecentCodexReset | null = null;
      const nextCodex = values.find((item) => item.provider === "codex");
      if (nextCodex) {
        detectedReset = detectRecentCodexReset(nextCodex, snapshotsRef.current.find((item) => item.provider === "codex") ?? null, now);
        setRecentCodexReset((current) => detectedReset ?? (isRecentCodexReset(current, now) ? current : null));
      }
      const previousRuntime = runtimeStateRef.current;
      const activity = recordSnapshotActivity(previousRuntime, snapshotsRef.current, values, detectedReset, preferencesRef.current.alertThreshold, now, preferencesRef.current.language, preferencesRef.current.notificationCooldownMinutes, forecast);
      let nextRuntimeState = activity.state;
      const notificationPreferences = preferencesRef.current;
      if (notificationPreferences.notificationsEnabled && !isQuietHour(now.getHours(), notificationPreferences.quietHoursStart, notificationPreferences.quietHoursEnd)) {
        for (const candidate of activity.notificationCandidates) {
          const item = candidate.event;
          const enabled = item.kind === "reset" ? notificationPreferences.notifyOnReset : item.kind === "recovered" ? notificationPreferences.notifyOnRecovery : item.kind === "quota" || item.kind === "warning";
          const key = candidate.key;
          if (!enabled || !canSendNotification(nextRuntimeState, key, notificationPreferences.notificationCooldownMinutes, now)) continue;
          if (await sendDesktopNotification(item.title, item.detail).catch(() => false)) {
            nextRuntimeState = { ...nextRuntimeState, lastNotifications: { ...nextRuntimeState.lastNotifications, [key]: now.toISOString() } };
          }
        }
      }
      if (refreshSequence.current !== sequence) return;
      if (nextRuntimeState !== previousRuntime) {
        commitRuntimeState({
          ...nextRuntimeState,
          comfortFeedback: runtimeStateRef.current.comfortFeedback,
          comfortPromptedDates: runtimeStateRef.current.comfortPromptedDates,
          comfortPersonId: runtimeStateRef.current.comfortPersonId,
          claudePlan: runtimeStateRef.current.claudePlan,
        });
      }
      setSnapshots((current) => {
        const merged = mergeSnapshots(current, values);
        snapshotsRef.current = merged;
        return merged;
      });
    } catch {
      if (refreshSequence.current !== sequence) return;
      setCodexResetForecast(null);
      failures.current += 1;
      setSnapshots((current) => {
        const next = current.length > 0
          ? current.map((item) => ({ ...item, status: "stale" as const, message: "Refresh failed. Please try again later." }))
          : [{ provider: "codex" as const, displayName: "CODEX", plan: null, shortWindow: null, weeklyWindow: null, resetCredits: null, resetCreditExpiresAt: [], updatedAt: new Date().toISOString(), status: "unavailable" as const, message: "Quota is temporarily unavailable. It will retry automatically." }];
        snapshotsRef.current = next;
        return next;
      });
    }
  }, [commitRuntimeState]);

  const codexSnapshot = snapshots.find((item) => item.provider === "codex");
  const codexFiveHourResetAt = codexSnapshot && fiveHourWindow(codexSnapshot)?.resetsAt;
  useEffect(() => {
    if (!startupReady || !providerFlags.codex || !preferences.autoRefreshFiveHourQuota) return;
    const delay = Date.parse(codexFiveHourResetAt ?? "") - Date.now();
    if (!(delay > 0 && delay <= 5 * 3_600_000)) return;
    const timer = window.setTimeout(() => {
      setPlanningNow(new Date());
      void refresh(true);
    }, delay + 500);
    return () => window.clearTimeout(timer);
  }, [startupReady, providerFlags.codex, preferences.autoRefreshFiveHourQuota, codexFiveHourResetAt, refresh]);

  const refreshQuotas = useCallback((manualProvider = false) => {
    setPlanningNow(new Date());
    void refresh(true);
    refreshClaudeQuota(manualProvider);
    if (manualProvider) refreshSharedClaudeQuota();
    refreshGeminiQuota(manualProvider);
  }, [refresh, refreshClaudeQuota, refreshGeminiQuota, refreshSharedClaudeQuota]);

  const loadVolcengineDiagnostics = useCallback(async () => {
    setDiagnosticsLoading(true);
    try {
      setDiagnostics(await getVolcengineDiagnostics());
    } catch (error) {
      setOperationError(errorMessage(error, t.errorUnavailable));
    } finally {
      setDiagnosticsLoading(false);
    }
  }, [t.errorUnavailable]);

  const closeControlSurface = useCallback(async (collapse = false) => {
    if (controlOpenRef.current) await closeControlCenterWindow();
    controlOpenRef.current = false;
    setControlOpen(false);
    // Panel switches keep the widget expanded; explicit close uses the layout effect.
    if (collapse && !effectiveStayExpanded(preferencesRef.current)) setCompact(true);
  }, []);

  const openVolcengineDiagnostics = useCallback(async () => {
    try { await closeControlSurface(); }
    catch { setOperationError("Control center close failed."); return; }
    setUpdateOpen(false);
    setDiagnosticsOpen(true);
    void loadVolcengineDiagnostics();
  }, [closeControlSurface, loadVolcengineDiagnostics]);

  const handleVolcengineReconnect = useCallback(async () => {
    setDiagnosticsOpen(true);
    setDiagnosticsLoading(diagnostics === null);
    setReconnecting(true);
    setOperationError(t.reconnectStarted);
    try {
      const value = await reconnectVolcengine();
      setDiagnostics(value);
      await refresh(true);
      setOperationError(t.reconnectSuccess);
    } catch (error) {
      setOperationError(errorMessage(error, t.reconnectFailed));
      try {
        setDiagnostics(await getVolcengineDiagnostics());
      } catch {
        // Preserve the actionable reconnect error when diagnostics also fail.
      }
    } finally {
      setDiagnosticsLoading(false);
      setReconnecting(false);
    }
  }, [diagnostics, refresh, t.reconnectFailed, t.reconnectStarted, t.reconnectSuccess]);

  useEffect(() => {
    void loadStartupState({ getPreferences, getRuntimeState, getDiagnostics: getAppDiagnostics, getAutostartEnabled }).then((startup) => {
      if (startup.preferences) {
        const normalized = normalizeWidgetPreferences(startup.preferences);
        preferencesRef.current = normalized;
        confirmedPreferencesRef.current = normalized;
        setPreferences(normalized);
      }
      if (startup.runtimeState) {
        runtimeStateRef.current = startup.runtimeState;
        setRuntimeState(startup.runtimeState);
      }
      if (startup.diagnostics) setAppDiagnostics(startup.diagnostics);
      if (startup.autostartEnabled !== null) setAutostartState(startup.autostartEnabled);
      if (startup.failures.length > 0) setOperationError(`Some startup checks failed: ${startup.failures.join(", ")}. Available saved state was preserved.`);
      setStartupReady(true);
      void getWidgetCorner().then(setCapsuleCorner).catch(() => undefined);
      void refresh(true);
    });
    return () => {
      for (const timer of consumptionTimers.current.values()) window.clearTimeout(timer);
      consumptionTimers.current.clear();
      if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    };
  }, [refresh]);

  const handleControlOpen = useCallback((page: ControlCenterPage): void => {
    setControlPage(page);
    if (controlOpenRef.current) return;
    controlOpenRef.current = true;
    // Cancel an already queued collapse before it can shrink the control center.
    ++hoverSequence.current;
    if (collapseTimer.current !== null) {
      window.clearTimeout(collapseTimer.current);
      collapseTimer.current = null;
    }
    hoverTargetExpanded.current = true;
    widgetTransitioning.current = false;
    delete document.documentElement.dataset.widgetCollapsing;
    setWidgetSurfaceSizing(false);
    setCompact(false);
    setDiagnosticsOpen(false);
    setUpdateOpen(false);
    setControlOpen(true);
    void openControlCenterWindow().catch(() => {
      controlOpenRef.current = false;
      setControlOpen(false);
      setOperationError(language === "en" ? "Control center could not be opened." : "无法打开控制中心。");
    });
    void getAppDiagnostics().then(setAppDiagnostics).catch(() => undefined);
  }, [language]);

  useEffect(() => {
    let cancelled = false;
    let cleanup: () => void = () => {};
    void listenDesktopEvents({ onPreferences: (value) => { const normalized = normalizeWidgetPreferences(value); ++preferenceSaveSequence.current; preferencesRef.current = normalized; confirmedPreferencesRef.current = normalized; setPreferences(normalized); }, onRefresh: refreshQuotas, onBackgroundSnapshots: (value) => void refresh(false, value), onUpdate: () => checkUpdate(true), onControlCenter: handleControlOpen, onWidgetCorner: setCapsuleCorner, onPreviewExpand: () => { hoverTargetExpanded.current = true; setCompact(false); } }).then((value) => {
      if (cancelled) value(); else cleanup = value;
    }).catch(() => setOperationError("Desktop event listener failed to start."));
    return () => { cancelled = true; cleanup(); };
  }, [checkUpdate, handleControlOpen, refresh, refreshQuotas]);

  const checkUpdateRef = useRef(checkUpdate);
  checkUpdateRef.current = checkUpdate;
  useEffect(() => {
    if (!startupReady || !preferences.automaticUpdates) return;
    let lastCheck = Number.NEGATIVE_INFINITY;
    const check = () => {
      if (!navigator.onLine || Date.now() - lastCheck < 60_000) return;
      lastCheck = Date.now();
      checkUpdateRef.current(false);
    };
    const startup = window.setTimeout(check, 12_000);
    const periodic = window.setInterval(check, 6 * 60 * 60_000);
    window.addEventListener("online", check);
    return () => { window.clearTimeout(startup); window.clearInterval(periodic); window.removeEventListener("online", check); };
  }, [startupReady, preferences.automaticUpdates]);

  useEffect(() => {
    const refreshWhenActive = () => { if (document.visibilityState === "visible") refreshQuotas(); };
    window.addEventListener("focus", refreshWhenActive);
    document.addEventListener("visibilitychange", refreshWhenActive);
    return () => {
      window.removeEventListener("focus", refreshWhenActive);
      document.removeEventListener("visibilitychange", refreshWhenActive);
    };
  }, [refreshQuotas]);

  useEffect(() => {
    if (hovered || preferences.pinnedProvider || snapshots.length < 2) return;
    const id = window.setInterval(() => setActiveIndex((value) => (value + 1) % snapshots.length), preferences.autoRotateSeconds * 1000);
    return () => window.clearInterval(id);
  }, [hovered, preferences.autoRotateSeconds, preferences.pinnedProvider, snapshots.length]);

  const orderedSnapshots = useMemo(() => {
    const order = normalizeProviderOrder(preferences.providerOrder);
    return [...snapshots].filter((item) => !preferences.hiddenProviders.includes(item.provider)).sort((left, right) => order.indexOf(left.provider) - order.indexOf(right.provider));
  }, [preferences.hiddenProviders, preferences.providerOrder, snapshots]);

  const current = preferences.pinnedProvider
    ? orderedSnapshots.find((item) => item.provider === preferences.pinnedProvider) ?? orderedSnapshots[0]
    : orderedSnapshots[activeIndex % Math.max(1, orderedSnapshots.length)];
  const compactLayout = effectiveCompactLayout(preferences, current?.provider ?? null);
  const stayExpanded = effectiveStayExpanded(preferences);
  // Token experience is not a quota percentage. Keep the quota policy's default
  // reference independent from every person's new token feedback and legacy data.
  const comfortCurve = useMemo(() => personalizeComfortCurve([]), []);
  const websiteResetWatch = useWebsiteResetProbability();
  const forecastAlert = activeResetWatch(codexResetForecast, planningNow);
  // Announced schedules light the bell, but never become a probability input.
  const resetWatch = forecastAlert?.signalKind === "scheduled"
    ? forecastAlert : websiteResetWatch ?? forecastAlert;
  // The shorter website poll controls how long its estimate can drive the plan.
  const websiteRisk = forecastAlert?.signalKind === "scheduled" ? null : websiteResetWatch?.resetChancePercent ?? null;
  // Keep the last usable history estimate through transient tracker failures.
  const forecastAge = planningNow.getTime() - Date.parse(historyResetForecast?.fetchedAt ?? "");
  const historyRisk = forecastAge >= -60_000 && forecastAge < 86_400_000
    ? historyResetForecast?.tomorrowRiskPercent ?? null : null;
  const planDay = planDateKey(planningNow);
  const manualRisk = activeManualResetRisk(preferences, planDay);
  const planningRisk = websiteRisk ?? manualRisk ?? historyRisk ?? 10;
  const effectiveResetForecast = codexResetForecast;
  const carryUsageHistory = useMemo(
    () => [...codexDailyUsageHistory, ...runtimeState.dailyUsage.filter((item) => item.provider === "codex")],
    [codexDailyUsageHistory, runtimeState.dailyUsage],
  );
  const carryInPercent = useMemo(
    () => estimateCarryInPercent(runtimeState.dailyRecommendations, carryUsageHistory),
    [carryUsageHistory, runtimeState.dailyRecommendations, usageDay],
  );
  const weeklyRemainingPercent = useMemo(() => {
    if (!current || current.provider !== "codex") return null;
    if (isCodexPlus(current) && fiveHourRemaining(current) !== null) return fiveHourRemaining(current);
    return trackedQuotaWindows(current).find(({ period }) => period === "weekly")?.window.remainingPercent ?? null;
  }, [current]);
  const personalUsageCalibration = useMemo(
    () => calibratePersonalUsage(carryUsageHistory, runtimeState.dailyRecommendations),
    [carryUsageHistory, runtimeState.dailyRecommendations, usageDay],
  );
  const localRecommendation = useMemo<DailyRecommendation | null>(() => {
    if (!current || current.provider !== "codex") return null;
    const weeklyWindow = trackedQuotaWindows(current).find(({ period }) => period === "weekly") ?? null;
    if (!weeklyWindow) return null;
    const genericRecommendation = buildMidnightQuotaPlan({
      snapshot: current,
      history: runtimeState.history,
      forecast: effectiveResetForecast,
      riskPercent: planningRisk,
      fatigueKneePercent: comfortCurve.xStarPercent,
      now: planningNow,
    });
    return genericRecommendation;
  }, [planningNow, planningRisk, comfortCurve.xStarPercent, current, effectiveResetForecast, runtimeState.history]);

  const planBasis = localRecommendation?.dayPlan && current?.weeklyWindow?.resetsAt ? {
    localDate: localRecommendation.dayPlan.localDate, anchorAt: localRecommendation.dayPlan.anchorAt,
    remainingPercent: localRecommendation.dayPlan.remainingPercent, resetsAt: new Date(current.weeklyWindow.resetsAt).toISOString(),
  } : null;
  const sharedPlan = useSharedDailyPlan(planBasis, manualRisk);
  const sharedBasis = sharedPlan.plan?.basis ?? planBasis;
  const sharedManualRisk = sharedPlan.plan ? sharedPlan.plan.risk.value : manualRisk;
  const sharedRisk = websiteRisk ?? sharedManualRisk ?? historyRisk ?? 10;
  const resetRiskSource = websiteRisk !== null ? "website"
    : sharedManualRisk !== null ? "manual"
    : historyRisk !== null ? "history" : "fallback";
  const dailyRecommendation: DailyRecommendation | null = localRecommendation && sharedBasis ? (() => {
    const target = sharedRecommendation(sharedBasis, sharedRisk);
    const used = Math.max(0, sharedBasis.remainingPercent - (current?.weeklyWindow?.remainingPercent ?? sharedBasis.remainingPercent));
    return { ...localRecommendation, targetPercent: target, safetyCapPercent: sharedBasis.remainingPercent,
      futureDays: (Date.parse(sharedBasis.resetsAt)-Date.parse(sharedBasis.anchorAt))/86400000,
      todayFractionRemaining: Math.max(0,Math.min(1,(Date.parse(`${sharedBasis.localDate}T00:00:00+08:00`)+86400000-Date.parse(sharedBasis.anchorAt))/86400000)),
      todayUsedPercent: used, additionalUsagePercent: Math.max(0,target-used), resetRiskPercent: sharedRisk,
      policyVersion: "shared-account-plan-v2", dayPlan: {...localRecommendation.dayPlan!,...sharedBasis} };
  })() : null;
  const planPeople = comfortUsage?.groups.filter(group => group.deviceIds.length > 0) ?? [];
  const planPerson = sharedPlan.deviceId ? planPeople.find(group => group.deviceIds.includes(sharedPlan.deviceId!)) : planPeople.find(group => group.id === comfortUsage?.localGroupId);
  const localPlanOverrides = !sharedPlan.connected && planPerson && preferences.dailyBudgetLocalDate === usageDay ? {[planPerson.id]:{value:preferences.dailyBudgetPercent,revision:0}} : {};
  const allocation = allocateSharedPlan(dailyRecommendation?.targetPercent ?? 0, planPeople.map(group=>group.id), sharedPlan.plan?.people ?? localPlanOverrides);
  const personalPlanBudget = planPerson ? allocation.allocations[planPerson.id] : preferences.dailyBudgetPercent;
  const totalPlanBudget = planPeople.length ? allocation.total : dailyRecommendation?.targetPercent ?? preferences.dailyBudgetPercent;

  useEffect(() => {
    if (!startupReady || current?.provider !== "codex" || !dailyRecommendation) return;
    const now = new Date();
    const localDate = dailyRecommendation.dayPlan?.localDate ?? localDateKey(now);
    const record = {
      provider: "codex" as const,
      localDate,
      targetPercent: dailyRecommendation.targetPercent,
      safetyCapPercent: dailyRecommendation.safetyCapPercent,
      resetRiskPercent: dailyRecommendation.resetRiskPercent,
      fatigueKneePercent: dailyRecommendation.fatigueKneePercent,
      carryInPercent: dailyRecommendation.carryInPercent,
      policyVersion: dailyRecommendation.policyVersion,
      updatedAt: now.toISOString(),
    };
    const currentRecords = runtimeStateRef.current.dailyRecommendations;
    const nextRecords = upsertDailyRecommendation(currentRecords, record);
    if (nextRecords === currentRecords) return;
    commitRuntimeState({ ...runtimeStateRef.current, dailyRecommendations: nextRecords });
  }, [commitRuntimeState, current?.provider, dailyRecommendation, startupReady]);
  const compactCapsuleRatio = useMemo(() => {
    if (!current || current.provider !== "codex") return null;
    if (isCodexPlus(current)) return fiveHourRemaining(current) ?? current.weeklyWindow?.remainingPercent ?? null;
    const quotaWindows = trackedQuotaWindows(current);
    const weeklyWindow = quotaWindows.find(({ period }) => period === "weekly") ?? quotaWindows[0] ?? null;
    const todayAdvice = buildTodayQuotaAdvice({
      rateLimitSnapshot: current.rateLimitSnapshot,
      weeklyWindow: weeklyWindow?.window ?? null,
      dailyUsage: codexDailyUsage,
      status: current.status,
      dynamicRecommendation: dailyRecommendation,
    });
    return dailyUsageRatio(todayAdvice.todayUsedPercent, totalPlanBudget);
  }, [codexDailyUsage, current, dailyRecommendation, totalPlanBudget]);
  const geminiView = useMemo(() => buildGeminiCockpitView(geminiQuota, planningNow), [geminiQuota, planningNow]);
  const { codex: showCodex, claude: showClaude, gemini: showGemini } = providerFlags;
  useEffect(() => {
    if (!startupReady || !isTauri()) return;
    const readings = menuBarQuotas(
      { codex: showCodex, claude: showClaude, gemini: showGemini },
      snapshots.find(snapshot => snapshot.provider === "codex"), claudeView, geminiView, planningNow,
    );
    void updateMenuBarQuotas(readings, language === "en").catch(() => undefined);
  }, [startupReady, language, showCodex, showClaude, showGemini, snapshots, claudeView, geminiView, planningNow]);
  const claudeCapsuleRatio = claudeView.fiveHourAwaitingRefresh ? null : claudeView.fiveHourUsed ?? claudeView.weeklyRemaining;
  const capsuleDimensions = useMemo(() => compactLayout === "capsule" ? resolveCapsuleLayout({
    mode: activeCockpitMode,
    codexEnabled: providerFlags.codex,
    claudeEnabled: providerFlags.claude,
    geminiEnabled: providerFlags.gemini,
    corner: capsuleCorner,
    codexRatio: compactCapsuleRatio,
    claudeRatio: claudeCapsuleRatio,
    geminiRatio: geminiFiveHourUsedPercent(geminiView.geminiFiveHour.remaining),
    sharedRatio: geminiFiveHourUsedPercent(geminiView.sharedFiveHour.remaining),
    fontScale: preferences.fontScale,
  }) : null, [activeCockpitMode, capsuleCorner, claudeCapsuleRatio, compactCapsuleRatio, compactLayout, geminiView.geminiFiveHour.remaining, geminiView.sharedFiveHour.remaining, preferences.fontScale, providerFlags.claude, providerFlags.codex, providerFlags.gemini]);
  const simulatePets = import.meta.env.DEV && !isTauri()
    && new URLSearchParams(window.location.search).get("petPreview") === "1";
  const showCapsulePets = preferences.petsEnabled && capsuleDimensions !== null;
  const petActivity = useTaskPetActivity(startupReady && showCapsulePets && !controlOpen);
  const visiblePets = activeCockpitMode === "ai" ? providerFlags : {
    codex: activeCockpitMode === "codex",
    claude: activeCockpitMode === "claude",
    gemini: activeCockpitMode === "gemini",
  };
  const petCount = Object.values(visiblePets).filter(Boolean).length;
  const petWidth = showCapsulePets ? petCount * PET_WIDTH + (petCount - 1) * PET_GAP : 0;
  const compactCapsuleWidth = capsuleDimensions ? Math.max(capsuleDimensions.width, petWidth) : undefined;
  const compactCapsuleHeight = capsuleDimensions ? capsuleDimensions.height + (showCapsulePets ? PET_OVERHANG : 0) : undefined;
  const codexWeeklyReset = showCodex && (activeCockpitMode === "codex" || activeCockpitMode === "ai")
    && current?.provider === "codex" && current.weeklyWindow && current.weeklyWindow.remainingPercent < 100
    ? current.weeklyWindow.resetsAt : null;
  const claudeWeeklyReset = claudeView.weeklyRemaining !== null && claudeView.weeklyRemaining < 100 ? claudeView.weeklyResetsAt : null;
  const geminiWeeklyReset = geminiView.geminiWeekly.remaining !== null && geminiView.geminiWeekly.remaining < 100 ? geminiView.geminiWeekly.resetsAt : null;
  const geminiSharedWeeklyReset = geminiView.sharedWeekly.remaining !== null && geminiView.sharedWeekly.remaining < 100 ? geminiView.sharedWeekly.resetsAt : null;
  const showClaudeBreakdown = providerFlags.claude && (activeCockpitMode === "claude" || activeCockpitMode === "ai") && !!claudeWeeklyReset;
  const showGeminiBreakdown = providerFlags.gemini && (activeCockpitMode === "gemini" || activeCockpitMode === "ai") && !!(geminiWeeklyReset || geminiSharedWeeklyReset);
  const weeklyProviderUsage = useSharedProviderUsage(
    startupReady && !compact && !controlOpen && (showClaudeBreakdown || showGeminiBreakdown),
    true,
  );
  const weeklyPersonCosts = useMemo(() => buildWeeklyPersonCosts(comfortUsage, weeklyProviderUsage, {
    codex: !compact && !controlOpen ? codexWeeklyReset : null,
    claude: claudeWeeklyReset,
    gemini: geminiWeeklyReset,
    "gemini-shared": geminiSharedWeeklyReset,
  }, planningNow, preferences.personRingColors), [comfortUsage, weeklyProviderUsage, compact, controlOpen, codexWeeklyReset, claudeWeeklyReset, geminiWeeklyReset, geminiSharedWeeklyReset, planningNow, preferences.personRingColors]);
  const dailyPersonCosts = useMemo(() => {
    const costs = buildDailyPersonCosts(comfortUsage, planningNow, preferences.personRingColors);
    return comfortUsageError ? { ...costs, partial: true } : costs;
  }, [comfortUsage, comfortUsageError, planningNow, preferences.personRingColors]);

  const savePreferences = useCallback((next: WidgetPreferences) => {
    const sequence = ++preferenceSaveSequence.current;
    const normalized = normalizeWidgetPreferences(next);
    preferencesRef.current = normalized;
    setPreferences(normalized);
    setOperationError(null);
    void updatePreferences(normalized)
      .then(() => { confirmedPreferencesRef.current = normalized; })
      .catch(() => {
        if (preferenceSaveSequence.current !== sequence) return;
        const confirmed = confirmedPreferencesRef.current;
        preferencesRef.current = confirmed;
        setPreferences(confirmed);
        setOperationError("Settings could not be saved. Previous state restored.");
      });
  }, []);

  const handleCockpitModeChange = useCallback((cockpitMode: WidgetPreferences["cockpitMode"]) => {
    savePreferences({ ...preferencesRef.current, cockpitMode });
  }, [savePreferences]);

  const saveManualPlan = (field: keyof PersonPlan, value: number | null) => {
    ++planEditSequence.current;
    const day = planDateKey(new Date());
    // Serialize writes so slider events cannot invert the persisted revision order.
    planSaveQueue.current = planSaveQueue.current.catch(() => undefined).then(async () => {
      try {
        await savePersonPlan(day, field, value);
        const next = planPreferences(preferencesRef.current, { [field]: value }, day);
        if (next) savePreferences(next);
      } catch (error) {
        if (error === "sync_not_configured") {
          const next = planPreferences(preferencesRef.current, { [field]: value }, day);
          if (next) savePreferences(next);
        } else setOperationError(language === "en" ? "Personal plan could not be saved. Check this device's person and sync settings." : "个人计划未保存，请检查本机人员归属与同步设置。");
      }
    });
  };

  useEffect(() => {
    if (!startupReady || !sharedPlan.scopeReady || sharedPlan.connected) return;
    let active = true; let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true; const sequence = planEditSequence.current;
      try {
        await planSaveQueue.current;
        const plan = await getPersonPlan(planDay);
        if (active && sequence === planEditSequence.current) {
          const next = planPreferences(preferencesRef.current, plan, planDay);
          if (next) savePreferences(next);
        }
      } catch { if (active) setOperationError(language === "en" ? "Shared personal settings are unavailable; local settings are preserved." : "共享个人配置暂不可用，已保留本地设置。"); }
      finally { pending = false; }
    };
    void refresh(); const timer = window.setInterval(() => void refresh(), 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [startupReady, planDay, language, savePreferences, sharedPlan.connected, sharedPlan.scopeReady]);

  const handleUpdateOpen = useCallback(async () => {
    try { await closeControlSurface(); }
    catch { setOperationError("Control center close failed."); return; }
    setDiagnosticsOpen(false);
    if (["idle", "current", "error"].includes(updateState.phase)) {
      checkUpdate(true);
      return;
    }
    setUpdateOpen(true);
  }, [checkUpdate, closeControlSurface, updateState.phase]);

  const handleUpdateDownload = useCallback(() => {
    if (updateState.info) void startUpdateDownload(updateState.info, true);
  }, [startUpdateDownload, updateState.info]);

  const handleUpdateInstall = useCallback(() => {
    const info = updateState.info;
    if (!info || updateState.phase !== "ready") return;
    ++updateSequence.current;
    if (!inlineUpdate.current) setUpdateOpen(true);
    setUpdateState({ phase: "installing", info, progress: updateState.progress, error: null });
    void createAutomaticBackup({ schemaVersion: 1, createdAt: new Date().toISOString(), preferences, runtimeState: runtimeStateRef.current })
      .then(() => installAppUpdate())
      .catch((error) => {
      setUpdateState({ phase: "error", info, progress: null, error: errorMessage(error, t.updateFailed) });
      setOperationError(t.updateFailed);
    });
  }, [preferences, t.updateFailed, updateState.info, updateState.phase, updateState.progress]);

  const handleUpdateSkip = useCallback(() => {
    const version = updateState.info?.version;
    if (!version) return;
    ++updateSequence.current;
    savePreferences({ ...preferences, skippedUpdateVersion: version });
    setUpdateState(EMPTY_UPDATE_STATE);
    setUpdateOpen(false);
    setOperationError(t.updateSkipped(version));
    void discardAppUpdate();
  }, [preferences, savePreferences, t, updateState.info?.version]);

  const handleUpdateRelease = useCallback(() => {
    void openReleasePage(updateState.info?.releaseUrl).catch(() => setOperationError(t.updateFailed));
  }, [t.updateFailed, updateState.info?.releaseUrl]);

  const backupBundle = useCallback(() => ({
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    appVersion: appDiagnostics?.appVersion ?? "unknown",
    preferences,
    runtimeState,
  }), [appDiagnostics?.appVersion, preferences, runtimeState]);

  const applyBackupBundle = useCallback(async (value: unknown) => {
    if (!value || typeof value !== "object") throw new Error("Backup file is invalid.");
    const bundle = value as { preferences?: Partial<WidgetPreferences>; runtimeState?: unknown };
    if (!bundle.preferences || !bundle.runtimeState) throw new Error("Backup file is missing settings or history.");
    const nextPreferences = normalizeWidgetPreferences(bundle.preferences);
    const nextRuntime = normalizeRuntimeState(bundle.runtimeState);
    ++preferenceSaveSequence.current;
    await Promise.all([updatePreferences(nextPreferences), updateRuntimeState(nextRuntime)]);
    preferencesRef.current = nextPreferences;
    confirmedPreferencesRef.current = nextPreferences;
    runtimeStateRef.current = nextRuntime;
    setPreferences(nextPreferences);
    setRuntimeState(nextRuntime);
    setOperationError(language === "en" ? "Backup restored." : "备份已恢复。");
  }, [language]);

  const handleExport = useCallback(() => {
    void exportAppData(backupBundle()).then((path) => {
      if (path) setOperationError(language === "en" ? `Backup exported: ${path}` : `备份已导出：${path}`);
    }).catch((error) => setOperationError(errorMessage(error, "Backup export failed.")));
  }, [backupBundle, language]);

  const handleImport = useCallback(() => {
    void importAppData().then((value) => value ? applyBackupBundle(value) : undefined).catch((error) => setOperationError(errorMessage(error, "Backup import failed.")));
  }, [applyBackupBundle]);

  const handleRestore = useCallback(() => {
    void restoreLatestBackup().then((value) => value ? applyBackupBundle(value) : undefined).catch((error) => setOperationError(errorMessage(error, "No automatic backup is available.")));
  }, [applyBackupBundle]);

  const handleCopyDiagnostics = useCallback(() => {
    const report = {
      generatedAt: new Date().toISOString(),
      app: appDiagnostics,
      providers: snapshots.map(({ provider, status, updatedAt }) => ({ provider, status, updatedAt })),
      historySamples: runtimeState.history.length,
      recentEvents: runtimeState.events.slice(0, 10),
    };
    void navigator.clipboard.writeText(JSON.stringify(report, null, 2))
      .then(() => setOperationError(language === "en" ? "Diagnostic report copied." : "诊断报告已复制。"))
      .catch(() => setOperationError(language === "en" ? "Could not copy the diagnostic report." : "无法复制诊断报告。"));
  }, [appDiagnostics, language, runtimeState.events, runtimeState.history.length, snapshots]);

  const handleHover = useCallback((value: boolean): void => {
    // Native resize can synthesize leave/enter while the pointer has not moved.
    // The compositor owns the surface until the current morph settles.
    if (usesWidgetMorph() && widgetTransitioning.current) return;
    if (!value && sliderInteracting.current) {
      sliderOutsideCard.current = true;
      return;
    }
    if (value) sliderOutsideCard.current = false;
    if (collapseTimer.current !== null) {
      window.clearTimeout(collapseTimer.current);
      collapseTimer.current = null;
    }
    setHovered(value);
    if (!value && (stayExpanded || controlOpen || controlOpenRef.current || diagnosticsOpen || updateOpen)) return;
    // Re-centering the native control-center window can fire a fresh mouse
    // enter event. Keep that event from enqueueing a normal widget resize.
    if (value && (controlOpen || controlOpenRef.current)) return;
    // Re-entering during the collapse grace period only cancels the timer;
    // it must not replay a capsule-to-panel morph on an already-open panel.
    if (value && !compact && usesWidgetMorph()) {
      hoverTargetExpanded.current = true;
      return;
    }
    if (value && !compact && hoverTargetExpanded.current) return;
    hoverTargetExpanded.current = value;
    if (value && !usesWidgetMorph()) refreshQuotas();
    if (value) {
      const sequence = ++hoverSequence.current;
      widgetTransitioning.current = true;
      delete document.documentElement.dataset.widgetCollapsing;
      const crossfade = prepareSurfaceCrossfade();
      setWidgetSurfaceSizing(true);
      setCompact(false);
      void waitForSurfacePaint()
        .then(() => {
          if (hoverSequence.current !== sequence) { crossfade.cancel(); return; }
          crossfade.start();
          return setWidgetExpanded(true, compactLayout, measureExpandedContentHeight());
        })
        .then(() => {
          if (hoverSequence.current !== sequence) return;
          widgetTransitioning.current = false;
          setWidgetSurfaceSizing(false);
          window.dispatchEvent(new Event("resize"));
          // Keep quota/network-driven React updates out of the opening tween.
          if (usesWidgetMorph()) refreshQuotas();
          // A genuine exit during the morph still collapses after settling;
          // synthesized resize events cannot reverse a half-painted surface.
          if (usesWidgetMorph()) window.requestAnimationFrame(() => {
            if (hoverSequence.current === sequence && !widgetTransitioning.current
              && !document.querySelector("#root > :is(.quota-card, .capsule-pet-preview)")?.matches(":hover")) handleHover(false);
          });
        })
        .catch(() => {
          if (hoverSequence.current === sequence) {
            widgetTransitioning.current = false;
            setWidgetSurfaceSizing(false);
            setCompact(false);
          }
          setOperationError("Widget expand failed.");
        });
      return;
    }
    const sequence = ++hoverSequence.current;
    collapseTimer.current = window.setTimeout(() => {
      if (hoverSequence.current !== sequence || controlOpenRef.current) return;
      widgetTransitioning.current = true;
      setWidgetSurfaceSizing(true);
      document.documentElement.dataset.widgetCollapsing = "true";
      void setWidgetExpanded(false, compactLayout, undefined, compactCapsuleWidth, compactCapsuleHeight)
        .then(() => {
          if (hoverSequence.current !== sequence) return;
          const crossfade = prepareSurfaceCrossfade();
          setCompact(true);
          return waitForSurfacePaint().then(() => {
            if (hoverSequence.current === sequence) crossfade.start();
            else crossfade.cancel();
          });
        })
        .then(() => {
          if (hoverSequence.current !== sequence) return;
          widgetTransitioning.current = false;
          setWidgetSurfaceSizing(false);
        })
        .catch(() => {
          if (hoverSequence.current === sequence) {
            widgetTransitioning.current = false;
            setWidgetSurfaceSizing(false);
            setCompact(true);
          }
          setOperationError("Widget collapse failed.");
        });
    }, usesWidgetMorph() ? 280 : 60);
  }, [compact, compactCapsuleHeight, compactCapsuleWidth, compactLayout, controlOpen, diagnosticsOpen, refreshQuotas, stayExpanded, updateOpen]);

  const visibleComfortPrompt = preferences.comfortReminderEnabled ? comfortPrompt : null;
  const comfortPromptKey = providerFlags.codex && (activeCockpitMode === "codex" || activeCockpitMode === "ai") && visibleComfortPrompt
    ? `${visibleComfortPrompt.personId ?? ""}:${visibleComfortPrompt.localDate}` : null;
  const canKeepComfortCurve = useMemo(() => {
    if (!visibleComfortPrompt) return false;
    const recordDates = runtimeState.comfortFeedback
      .filter(record => (record.personId ?? null) === (visibleComfortPrompt.personId ?? null) && record.localDate <= visibleComfortPrompt.localDate)
      .map(record => record.localDate);
    return new Set(recordDates).size >= 14;
  }, [runtimeState.comfortFeedback, visibleComfortPrompt]);
  useEffect(() => {
    if (simulatePets || !comfortPromptKey) {
      autoExpandedComfortPrompt.current = null;
      return;
    }
    if (controlOpen || autoExpandedComfortPrompt.current === comfortPromptKey) return;
    autoExpandedComfortPrompt.current = comfortPromptKey;
    // An open panel already has room for the check-in via its normal content resize.
    if (!compactRef.current) return;
    if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    hoverTargetExpanded.current = true;
    delete document.documentElement.dataset.widgetCollapsing;
    widgetTransitioning.current = true;
    setWidgetSurfaceSizing(true);
    setCompact(false);
    const sequence = ++hoverSequence.current;
    void waitForSurfacePaint()
      .then(() => hoverSequence.current === sequence ? setWidgetExpanded(true, compactLayout, measureExpandedContentHeight()) : undefined)
      .then(() => {
        if (hoverSequence.current !== sequence) return;
        widgetTransitioning.current = false;
        setWidgetSurfaceSizing(false);
        window.dispatchEvent(new Event("resize"));
      })
      .catch(() => {
        if (hoverSequence.current === sequence) {
          widgetTransitioning.current = false;
          setWidgetSurfaceSizing(false);
          setOperationError("Widget expand failed.");
        }
      });
    return () => {
      if (hoverSequence.current !== sequence) return;
      hoverSequence.current += 1;
      widgetTransitioning.current = false;
      setWidgetSurfaceSizing(false);
    };
  }, [comfortPromptKey, compactLayout, controlOpen, simulatePets]);

  const handleSliderInteraction = useCallback((active: boolean) => {
    sliderInteracting.current = active;
    if (active) {
      sliderOutsideCard.current = false;
      if (collapseTimer.current !== null) {
        window.clearTimeout(collapseTimer.current);
        collapseTimer.current = null;
      }
      setHovered(true);
      return;
    }
    if (sliderOutsideCard.current) {
      sliderOutsideCard.current = false;
      handleHover(false);
    }
  }, [handleHover]);

  useEffect(() => {
    const finishStrandedSliderInteraction = () => {
      if (!sliderInteracting.current) return;
      sliderInteracting.current = false;
      if (!sliderOutsideCard.current) return;
      sliderOutsideCard.current = false;
      handleHover(false);
    };
    // The native range input owns its drag path. These window-level listeners
    // cover releases outside the webview and focus loss during a native window
    // transition, so auto-collapse cannot stay blocked.
    window.addEventListener("pointerup", finishStrandedSliderInteraction, true);
    window.addEventListener("pointercancel", finishStrandedSliderInteraction, true);
    window.addEventListener("blur", finishStrandedSliderInteraction);
    return () => {
      window.removeEventListener("pointerup", finishStrandedSliderInteraction, true);
      window.removeEventListener("pointercancel", finishStrandedSliderInteraction, true);
      window.removeEventListener("blur", finishStrandedSliderInteraction);
    };
  }, [handleHover]);

  useEffect(() => {
    if (!stayExpanded || controlOpen) return;
    if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    hoverTargetExpanded.current = true;
    delete document.documentElement.dataset.widgetCollapsing;
    widgetTransitioning.current = true;
    setWidgetSurfaceSizing(true);
    setCompact(false);
    const sequence = ++hoverSequence.current;
    void waitForSurfacePaint()
      .then(() => hoverSequence.current === sequence ? setWidgetExpanded(true, compactLayout, measureExpandedContentHeight()) : undefined)
      .then(() => {
        if (hoverSequence.current !== sequence) return;
        widgetTransitioning.current = false;
        setWidgetSurfaceSizing(false);
        window.dispatchEvent(new Event("resize"));
      })
      .catch(() => {
        if (hoverSequence.current === sequence) {
          widgetTransitioning.current = false;
          setWidgetSurfaceSizing(false);
          setOperationError("Widget expand failed.");
        }
      });
    return () => {
      if (hoverSequence.current !== sequence) return;
      hoverSequence.current += 1;
      widgetTransitioning.current = false;
      setWidgetSurfaceSizing(false);
    };
  }, [compactLayout, controlOpen, stayExpanded]);

  useEffect(() => {
    if (!compact || stayExpanded || controlOpen || controlOpenRef.current || widgetTransitioning.current) return;
    void syncCompactWidgetSize(compactLayout, compactCapsuleWidth, compactCapsuleHeight).catch(() => setOperationError("Widget layout resize failed."));
  }, [compact, compactCapsuleHeight, compactCapsuleWidth, compactLayout, controlOpen, stayExpanded]);

  useEffect(() => {
    if (compact || controlOpen) return;
    const card = document.querySelector<HTMLElement>(".quota-card");
    if (!card) return;
    const body = card.querySelector(".codex-focus-body");
    let animationFrame: number | null = null;
    let lastHeight = 0;
    const syncHeight = () => {
      animationFrame = null;
      if (widgetTransitioning.current || controlOpenRef.current) return;
      // Decorative layers intentionally extend beyond the rounded card. Their
      // scroll overflow must not inflate the native window at screen edges.
      const contentHeight = expandedSurfaceHeight(card);
      if (contentHeight === undefined || Math.abs(contentHeight - lastHeight) < 1) return;
      lastHeight = contentHeight;
      void resizeWidgetToContent(contentHeight, body !== null).catch(() => setOperationError("Widget resize failed."));
    };
    const scheduleSync = () => {
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
      animationFrame = window.requestAnimationFrame(syncHeight);
    };
    scheduleSync();
    const resizeObserver = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleSync);
    resizeObserver?.observe(card);
    if (body) resizeObserver?.observe(body);
    window.addEventListener("resize", scheduleSync);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", scheduleSync);
      if (animationFrame !== null) window.cancelAnimationFrame(animationFrame);
    };
  }, [activeCockpitMode, compact, controlOpen, showCapsulePets]);

  useEffect(() => {
    if (!appDiagnostics?.previewMetricsEnabled || !startupReady || !current) return;
    const timer = window.setTimeout(() => {
      const rootSurface = document.querySelector<HTMLElement>(":is(#root, #root > .capsule-pet-preview) > :is(.quota-card, .quota-orb, .quota-island)");
      if (!rootSurface) return;
      const rootRect = rootSurface.getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll<HTMLElement>(".codex-ring-card")).map((el) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          label: el.getAttribute("aria-label"),
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
          clippedX: el.scrollWidth > el.clientWidth + 1,
          color: style.color,
        };
      });
      const tiles = Array.from(document.querySelectorAll<HTMLElement>(".capsule-tile, .quota-orb:not(.quota-orb--multi-row) .capsule-quota-readout")).map((el) => {
        const r = el.getBoundingClientRect();
        return {
          className: el.className,
          label: el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "",
          left: Math.round(r.left),
          top: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        };
      });
      const cornerEl = document.querySelector<HTMLElement>(".quota-orb--corner-l");
      let emptyQuadrantCheck: Record<string, unknown> | null = null;
      if (cornerEl) {
        const empty = cornerEl.dataset.emptyQuadrant ?? "";
        const ex = empty.startsWith("left-") ? rootRect.left + rootRect.width * 0.25 : rootRect.left + rootRect.width * 0.75;
        const ey = empty.endsWith("-top") ? rootRect.top + 20 : rootRect.bottom - 20;
        const hit = document.elementFromPoint(ex, ey);
        const bg = getComputedStyle(cornerEl).backgroundColor;
        emptyQuadrantCheck = {
          emptyQuadrant: empty,
          probePoint: [Math.round(ex), Math.round(ey)],
          hitTag: hit?.tagName ?? null,
          hitInsideTile: Boolean(hit?.closest(".capsule-tile")),
          outerBackground: bg,
          outerPointerEvents: getComputedStyle(cornerEl).pointerEvents,
        };
      }
      void reportPreviewMetrics({
        compact,
        activeCockpitMode,
        capsuleCorner,
        appearance: resolvedAppearance,
        viewport: { width: window.innerWidth, height: window.innerHeight },
        surfaceRect: { left: Math.round(rootRect.left), top: Math.round(rootRect.top), width: Math.round(rootRect.width), height: Math.round(rootRect.height) },
        surfaceClippedX: rootSurface.scrollWidth > rootSurface.clientWidth + 2,
        cards,
        tiles,
        emptyQuadrantCheck,
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [activeCockpitMode, appDiagnostics?.previewMetricsEnabled, capsuleCorner, compact, current, geminiQuota, claudeQuota, claudeShared.snapshot, resolvedAppearance, startupReady]);

  if (!current) return <div className="loading-card" aria-label={t.loadingQuota}><span /><span /><span /></div>;

  const withPets = (surface: ReactNode) => showCapsulePets && !controlOpen ? (
    <div className={`capsule-pet-preview capsule-pet-preview--${compact ? "compact" : "expanded"}`}
      style={{ "--pet-overhang": `${PET_OVERHANG}px`, "--pet-width": `${PET_WIDTH}px`, "--pet-gap": `${PET_GAP}px` } as CSSProperties}
      onMouseEnter={compact ? undefined : () => handleHover(true)}
      onMouseLeave={compact ? undefined : () => handleHover(false)}>
      <TaskPetPreview english={language === "en"} enabled={visiblePets} simulate={simulatePets} activity={petActivity} />
      {surface}
    </div>
  ) : surface;

  if (compact) {
    const selectCompactProvider = (provider: ProviderId) => {
      const index = orderedSnapshots.findIndex((item) => item.provider === provider);
      if (index >= 0) setActiveIndex(index);
    };
    const compactWidget = compactLayout === "bar" ? (
      <QuotaIsland
        snapshot={current}
        snapshots={orderedSnapshots}
        language={language}
        colorTheme={preferences.colorTheme}
        accentColor={preferences.accentColor}
        resolvedAppearance={resolvedAppearance}
        onSelectProvider={selectCompactProvider}
        onDrag={() => { void startDragging().catch(() => setOperationError("Widget drag failed.")); }}
        onActivate={() => handleHover(true)}
      />
    ) : (
      <QuotaOrb
        snapshot={current}
        capsuleLiquidGlass={preferences.capsuleLiquidGlass}
        resetWatch={resetWatch}
        language={language}
        compactLayout={compactLayout}
        colorTheme={preferences.colorTheme}
        accentColor={preferences.accentColor}
        resolvedAppearance={resolvedAppearance}
        dailyUsage={codexDailyUsage}
        dailyRecommendation={dailyRecommendation}
        dailyBudgetPercent={totalPlanBudget}
        fontScale={preferences.fontScale}
        cockpitMode={activeCockpitMode}
        codexEnabled={providerFlags.codex}
        claudeEnabled={providerFlags.claude}
        geminiEnabled={providerFlags.gemini}
        capsuleCorner={capsuleCorner}
        claudeWeeklyRemaining={claudeView.weeklyRemaining}
        claudeFiveHourUsed={claudeView.fiveHourUsed}
        claudeFiveHourAwaitingRefresh={claudeView.fiveHourAwaitingRefresh}
        geminiFiveHourRemaining={geminiView.geminiFiveHour.remaining}
        geminiWeeklyRemaining={geminiView.geminiWeekly.remaining}
        sharedFiveHourRemaining={geminiView.sharedFiveHour.remaining}
        sharedWeeklyRemaining={geminiView.sharedWeekly.remaining}
        geminiStatus={geminiView.quotaStatus}
        onPointerDrag={() => startCapsulePointerDrag(() => setOperationError("Widget drag failed."))}
        onDrag={() => { void startDragging().catch(() => setOperationError("Widget drag failed.")); }}
        onActivate={() => handleHover(true)}
      />
    );
    return withPets(compactWidget);
  }

  return withPets(
    <QuotaCard
      snapshot={current}
      snapshots={orderedSnapshots}
      preferences={{ ...preferences, dailyBudgetPercent: personalPlanBudget }}
      sharedBudgetPercent={totalPlanBudget}
      codexDailyUsage={codexDailyUsage}
      dailyPersonCosts={dailyPersonCosts}
      weeklyPersonCosts={weeklyPersonCosts}
      dailyRecommendation={dailyRecommendation}
      personalUsageCalibration={personalUsageCalibration}
      comfortPrompt={visibleComfortPrompt}
      onKeepComfortCurve={canKeepComfortCurve ? () => savePreferences({ ...preferencesRef.current, comfortReminderEnabled: false }) : undefined}
      comfortSaving={comfortSaving}
      comfortSaveError={comfortSaveError ?? (comfortSyncError ? (language === "en" ? "Synced comfort records could not be read; local records are preserved." : "同步体验暂时无法读取，本地记录已保留。") : null)}
      onComfortSelect={handleComfortSelect}
      claudeView={providerFlags.claude ? claudeView : null}
      claudeShared={claudeShared}
      geminiView={providerFlags.gemini ? geminiView : null}
      onGeminiRefresh={refreshGeminiQuota}
      capsuleCorner={capsuleCorner}
      onClaudeLogin={handleClaudeLogin}
      claudeLogin={claudeLogin}
      now={planningNow}
      onCockpitModeChange={handleCockpitModeChange}
      onDailyBudgetChange={(value) => { if (planPerson && sharedPlan.connected) sharedPlan.change("person", value, planPerson.id); else if (sharedPlan.scopeReady) saveManualPlan("dailyBudgetPercent", value); }}
      onResetRiskChange={(value) => {
        if (websiteRisk !== null) return;
        if (sharedPlan.connected) sharedPlan.change("risk", value);
        else if (sharedPlan.scopeReady) saveManualPlan("resetRiskOverridePercent", value);
      }}
      onResetDailyBudget={() => {
        if (!dailyRecommendation) return;
        if(planPerson && sharedPlan.connected){sharedPlan.change("person",null,planPerson.id);return;}
        if (sharedPlan.scopeReady) {
          saveManualPlan("dailyBudgetPercent", null);
          savePreferences({
            ...preferencesRef.current,
            dailyBudgetPercent: dailyRecommendation.targetPercent / Math.max(1, planPeople.length),
            dailyBudgetLocalDate: null,
          });
        }
      }}
      onSliderInteraction={handleSliderInteraction}
      resolvedAppearance={resolvedAppearance}
      onSelectProvider={(provider: ProviderId) => {
        const index = orderedSnapshots.findIndex((item) => item.provider === provider);
        if (index < 0) return;
        setActiveIndex(index);
        if (preferences.pinnedProvider) savePreferences({ ...preferences, pinnedProvider: provider });
      }}
      onLanguage={() => savePreferences({ ...preferences, language: nextLanguage(language) })}
      onToggleStayExpanded={() => savePreferences({ ...preferences, stayExpanded: !preferences.stayExpanded })}
      onReorderProviders={(providerOrder) => {
        const visibleOrder = providerOrder.filter((provider) => orderedSnapshots.some((item) => item.provider === provider));
        const nextIndex = visibleOrder.indexOf(current.provider);
        if (nextIndex >= 0) setActiveIndex(nextIndex);
        savePreferences({ ...preferences, providerOrder });
      }}
      onLock={() => { setOperationError(null); void setAlwaysOnTop(!preferences.alwaysOnTop).then((value) => { const normalized = normalizeWidgetPreferences(value); ++preferenceSaveSequence.current; preferencesRef.current = normalized; confirmedPreferencesRef.current = normalized; setPreferences(normalized); }).catch(() => setOperationError("Always-on-top toggle failed.")); }}
      onDrag={() => { void startDragging().catch(() => setOperationError("Widget drag failed.")); }}
      onHover={(value) => {
        if (value || !showCapsulePets || controlOpen
          || !document.querySelector(".capsule-pet-preview--expanded:hover")) handleHover(value);
      }}
      onRefresh={() => refreshQuotas(true)}
      onDiagnostics={openVolcengineDiagnostics}
      onCloseDiagnostics={() => setDiagnosticsOpen(false)}
      onReconnect={() => void handleVolcengineReconnect()}
      diagnostics={diagnostics}
      diagnosticsOpen={diagnosticsOpen}
      diagnosticsLoading={diagnosticsLoading}
      reconnecting={reconnecting}
      recentCodexReset={recentCodexReset}
      resetWatch={resetWatch}
      resetRiskSource={resetRiskSource}
      resetForecast={effectiveResetForecast}
      onOpenResetForecast={(url) => {
        // Opening a browser can hide the widget without firing mouseleave.
        // Start the ordinary collapse path before focus moves away.
        handleHover(false);
        void openExternalUrl(url).catch(() => setOperationError("Reset forecast could not be opened."));
      }}
      paceBaselines={runtimeState.dailyPaceBaselines}
      history={runtimeState.history}
      dailyUsage={runtimeState.dailyUsage}
      updateState={updateState}
      updateOpen={updateOpen}
      onUpdateOpen={handleUpdateOpen}
      onUpdateClose={() => setUpdateOpen(false)}
      onUpdateDownload={handleUpdateDownload}
      onUpdateInstall={handleUpdateInstall}
      onUpdateRetry={() => checkUpdate(true)}
      onUpdateLater={() => setUpdateOpen(false)}
      onUpdateSkip={handleUpdateSkip}
      onUpdateRelease={handleUpdateRelease}
      controlOpen={controlOpen}
      onControlOpen={() => handleControlOpen("usage")}
      controlCenter={(
        <ControlCenter
          page={controlPage}
          onPageChange={setControlPage}
          preferences={preferences}
          language={language}
          comfortFeedback={runtimeState.comfortFeedback}
          dailyUsage={runtimeState.dailyUsage}
          dailyUsageHistory={codexDailyUsageHistory}
          dailyRecommendation={dailyRecommendation}
          weeklyRemainingPercent={weeklyRemainingPercent}
          carryInPercent={carryInPercent}
          onComfortFeedback={handleComfortHistoryChange}
          comfortUsage={comfortUsage}
          comfortPersonId={comfortPersonId}
          comfortUsageError={comfortUsageError}
          comfortSaving={comfortSaving}
          comfortSaveError={comfortSaveError ?? (comfortSyncError ? (language === "en" ? "Synced comfort records could not be read; local records are preserved." : "同步体验暂时无法读取，本地记录已保留。") : null)}
          onComfortPersonChange={handleComfortPersonChange}
          onComfortSnapshotRefresh={handleComfortSnapshotRefresh}
          onUsageGroupsChange={refreshUsageAndSharedClaude}
          onCheckUpdate={() => checkUpdate(true, true)}
          updateBusy={["checking", "downloading", "installing"].includes(updateState.phase)}
          updateContent={<InlineUpdate state={updateState} language={language}
            onDownload={() => { inlineUpdate.current = true; handleUpdateDownload(); }}
            onInstall={handleUpdateInstall} onRetry={() => checkUpdate(true, true)}
            onOpenRelease={handleUpdateRelease} />}
          onClose={() => {
            void closeControlSurface(true).catch(() => setOperationError("Control center close failed."));
          }}
          onRefresh={() => {
            setPlanningNow(new Date());
            void refresh(true);
          }}
          onOpenCodexResets={() => void openExternalUrl(CODEX_RESETS_URL).catch(() => setOperationError(language === "en" ? "Codex Resets could not be opened." : "无法打开 Codex Resets。"))}
          onDrag={() => { void startDragging().catch(() => setOperationError("Control center drag failed.")); }}
          onPreferences={savePreferences}
          onSliderInteraction={handleSliderInteraction}
          autostartEnabled={autostartEnabled}
          onAutostart={(enabled) => {
            const previous = autostartEnabled;
            setAutostartState(enabled);
            void setAutostartEnabled(enabled).then(setAutostartState).catch(() => { setAutostartState(previous); setOperationError(language === "en" ? "Autostart could not be changed." : "无法修改开机启动设置。"); });
          }}
        />
      )}
      isConsuming={consumingProviders.has(current.provider)}
      consumingProviders={consumingProviders}
      notice={operationError}
    />
  );
}
