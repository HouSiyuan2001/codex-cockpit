import { DEFAULT_PROVIDER_ORDER, normalizeProviderOrder } from "./providers";
import { DEFAULT_FONT_FAMILY, normalizeFontFamily } from "./fonts";
import { normalizeCockpitMode } from "./claudeCockpit";
import type { ProviderId, WidgetPreferences, WindowCompactLayout } from "../types";

export function defaultFontScaleForPlatform(_userAgent: string): number {
  return 1.5;
}

const defaultFontScale = defaultFontScaleForPlatform(
  typeof navigator === "undefined" ? "" : navigator.userAgent,
);

export const DEFAULT_WIDGET_PREFERENCES: WidgetPreferences = {
  codexFocusMode: true,
  dailyBudgetPercent: 14.3,
  dailyBudgetLocalDate: null,
  resetRiskOverridePercent: null,
  resetRiskLocalDate: null,
  resetRiskManualEnabled: false,
  locked: false,
  alwaysOnTop: true,
  stayExpanded: false,
  comfortReminderEnabled: true,
  pinnedProvider: "codex",
  providerOrder: DEFAULT_PROVIDER_ORDER,
  autoRotateSeconds: 12,
  language: "zh-CN",
  skippedUpdateVersion: null,
  hiddenProviders: ["qoder", "trae", "workbuddy", "volcengine", "antigravity"],
  collapsedProviders: [],
  layoutMode: "standard",
  compactLayout: "float",
  expandedLayout: "dashboard",
  colorTheme: "aurora",
  appearanceMode: "light",
  fontFamily: DEFAULT_FONT_FAMILY,
  fontScale: defaultFontScale,
  backgroundBlur: true,
  capsuleLiquidGlass: false,
  petsEnabled: true,
  riskFirst: false,
  showHistorySparklines: true,
  accentColor: "#397ae0",
  alertThreshold: 15,
  notificationsEnabled: true,
  notifyOnReset: true,
  notifyOnRecovery: true,
  quietHoursStart: 22,
  quietHoursEnd: 8,
  notificationCooldownMinutes: 120,
  updateChannel: "stable",
  automaticUpdates: false,
  cockpitMode: "codex",
  codexEnabled: true,
  autoRefreshFiveHourQuota: false,
  claudeEnabled: false,
  geminiEnabled: false,
};

export function effectiveCompactLayout(preferences: WidgetPreferences, provider: ProviderId | null): WindowCompactLayout {
  return preferences.codexFocusMode && provider === "codex" ? "capsule" : preferences.compactLayout;
}

export function effectiveStayExpanded(preferences: WidgetPreferences): boolean {
  return preferences.stayExpanded;
}

const providerSet = new Set<ProviderId>(DEFAULT_PROVIDER_ORDER);

function providerList(value: unknown): ProviderId[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item): item is ProviderId => providerSet.has(item as ProviderId)))];
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.round(value)))
    : fallback;
}

function boundedDecimal(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(max, value)) * 10) / 10
    : fallback;
}

function optionalBoundedDecimal(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(min, Math.min(max, value)) * 10) / 10
    : null;
}

function boundedFontScale(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(Math.max(1, Math.min(2, value)) * 20) / 20
    : DEFAULT_WIDGET_PREFERENCES.fontScale;
}

function booleanValue(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function safeSkippedVersion(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 && normalized.length <= 64 ? normalized : null;
}

function safeUsageDate(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

type LegacyWidgetPreferences = Partial<WidgetPreferences> & { visualStyle?: unknown };

export function normalizeWidgetPreferences(value: LegacyWidgetPreferences | null | undefined): WidgetPreferences {
  const candidate = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const hiddenProviders = providerList(candidate.hiddenProviders);
  const pinnedProvider = providerSet.has(candidate.pinnedProvider as ProviderId) ? candidate.pinnedProvider as ProviderId : null;
  const layoutMode = candidate.layoutMode === "compact" || candidate.layoutMode === "detailed" ? candidate.layoutMode : "standard";
  const compactLayout = candidate.compactLayout === "bar" || candidate.compactLayout === "ring" || candidate.compactLayout === "float"
    ? candidate.compactLayout
    : candidate.visualStyle === "island" ? "bar" : "float";
  const expandedLayout = candidate.expandedLayout === "provider-bar" || candidate.expandedLayout === "stacked" || candidate.expandedLayout === "dashboard"
    ? candidate.expandedLayout
    : candidate.visualStyle === "island" ? "provider-bar" : "dashboard";
  const colorTheme = candidate.colorTheme === "graphite" || candidate.colorTheme === "paper" || candidate.colorTheme === "aurora"
    ? candidate.colorTheme
    : candidate.visualStyle === "graphite" || candidate.visualStyle === "paper"
      ? candidate.visualStyle
      : "aurora";
  const appearanceMode = candidate.appearanceMode === "system" || candidate.appearanceMode === "light" || candidate.appearanceMode === "dark"
    ? candidate.appearanceMode
    : DEFAULT_WIDGET_PREFERENCES.appearanceMode;
  const accentColor = typeof candidate.accentColor === "string" && /^#[0-9a-f]{6}$/i.test(candidate.accentColor)
    ? candidate.accentColor
    : DEFAULT_WIDGET_PREFERENCES.accentColor;
  return {
    codexFocusMode: booleanValue(candidate.codexFocusMode, DEFAULT_WIDGET_PREFERENCES.codexFocusMode),
    dailyBudgetPercent: boundedDecimal(candidate.dailyBudgetPercent, DEFAULT_WIDGET_PREFERENCES.dailyBudgetPercent, 1, 100),
    dailyBudgetLocalDate: safeUsageDate(candidate.dailyBudgetLocalDate),
    resetRiskOverridePercent: optionalBoundedDecimal(candidate.resetRiskOverridePercent, 0, 100),
    resetRiskLocalDate: safeUsageDate(candidate.resetRiskLocalDate),
    resetRiskManualEnabled: candidate.resetRiskManualEnabled === true,
    locked: booleanValue(candidate.locked, DEFAULT_WIDGET_PREFERENCES.locked),
    alwaysOnTop: booleanValue(candidate.alwaysOnTop, DEFAULT_WIDGET_PREFERENCES.alwaysOnTop),
    stayExpanded: booleanValue(candidate.stayExpanded, DEFAULT_WIDGET_PREFERENCES.stayExpanded),
    comfortReminderEnabled: booleanValue(candidate.comfortReminderEnabled, DEFAULT_WIDGET_PREFERENCES.comfortReminderEnabled),
    pinnedProvider,
    providerOrder: normalizeProviderOrder(Array.isArray(candidate.providerOrder) ? candidate.providerOrder as ProviderId[] : DEFAULT_PROVIDER_ORDER),
    autoRotateSeconds: boundedInteger(candidate.autoRotateSeconds, DEFAULT_WIDGET_PREFERENCES.autoRotateSeconds, 5, 300),
    language: candidate.language === "en" ? "en" : "zh-CN",
    skippedUpdateVersion: safeSkippedVersion(candidate.skippedUpdateVersion),
    hiddenProviders: hiddenProviders.length >= DEFAULT_PROVIDER_ORDER.length ? [] : hiddenProviders,
    collapsedProviders: providerList(candidate.collapsedProviders),
    layoutMode,
    compactLayout,
    expandedLayout,
    colorTheme,
    appearanceMode,
    fontFamily: normalizeFontFamily(candidate.fontFamily, DEFAULT_WIDGET_PREFERENCES.fontFamily),
    fontScale: boundedFontScale(candidate.fontScale),
    backgroundBlur: booleanValue(candidate.backgroundBlur, DEFAULT_WIDGET_PREFERENCES.backgroundBlur),
    capsuleLiquidGlass: booleanValue(candidate.capsuleLiquidGlass, DEFAULT_WIDGET_PREFERENCES.capsuleLiquidGlass),
    petsEnabled: booleanValue(candidate.petsEnabled, DEFAULT_WIDGET_PREFERENCES.petsEnabled),
    personRingColors: Object.fromEntries(Object.entries(candidate.personRingColors && typeof candidate.personRingColors === "object" && !Array.isArray(candidate.personRingColors) ? candidate.personRingColors : {}).filter(([id, color]) => id.length > 0 && id.length <= 128 && typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)).slice(0, 128)),
    riskFirst: booleanValue(candidate.riskFirst, DEFAULT_WIDGET_PREFERENCES.riskFirst),
    showHistorySparklines: booleanValue(candidate.showHistorySparklines, DEFAULT_WIDGET_PREFERENCES.showHistorySparklines),
    accentColor,
    alertThreshold: boundedInteger(candidate.alertThreshold, DEFAULT_WIDGET_PREFERENCES.alertThreshold, 1, 99),
    notificationsEnabled: booleanValue(candidate.notificationsEnabled, DEFAULT_WIDGET_PREFERENCES.notificationsEnabled),
    notifyOnReset: booleanValue(candidate.notifyOnReset, DEFAULT_WIDGET_PREFERENCES.notifyOnReset),
    notifyOnRecovery: booleanValue(candidate.notifyOnRecovery, DEFAULT_WIDGET_PREFERENCES.notifyOnRecovery),
    quietHoursStart: boundedInteger(candidate.quietHoursStart, DEFAULT_WIDGET_PREFERENCES.quietHoursStart, 0, 23),
    quietHoursEnd: boundedInteger(candidate.quietHoursEnd, DEFAULT_WIDGET_PREFERENCES.quietHoursEnd, 0, 23),
    notificationCooldownMinutes: boundedInteger(candidate.notificationCooldownMinutes, DEFAULT_WIDGET_PREFERENCES.notificationCooldownMinutes, 5, 1440),
    updateChannel: candidate.updateChannel === "stable" ? "stable" : candidate.updateChannel === "beta" ? "beta" : DEFAULT_WIDGET_PREFERENCES.updateChannel,
    automaticUpdates: booleanValue(candidate.automaticUpdates, DEFAULT_WIDGET_PREFERENCES.automaticUpdates),
    ...(() => {
      const geminiEnabled = candidate.geminiEnabled === true;
      const requestedMode = normalizeCockpitMode(candidate.cockpitMode, geminiEnabled);
      // Only profiles saved before the Claude switch need to infer its value.
      const claudeEnabled = candidate.claudeEnabled === true
        || (candidate.claudeEnabled === undefined
          && (requestedMode === "claude" || (requestedMode === "ai" && !geminiEnabled)));
      const codexEnabled = candidate.codexEnabled !== false || (!claudeEnabled && !geminiEnabled);
      const enabledCount = Number(codexEnabled) + Number(claudeEnabled) + Number(geminiEnabled);
      const valid = (requestedMode === "codex" && codexEnabled)
        || (requestedMode === "claude" && claudeEnabled)
        || (requestedMode === "gemini" && geminiEnabled)
        || (requestedMode === "ai" && enabledCount >= 2);
      const cockpitMode: WidgetPreferences["cockpitMode"] = valid
        ? requestedMode
        : codexEnabled ? "codex" : claudeEnabled ? "claude" : "gemini";
      return {
        cockpitMode,
        codexEnabled,
        autoRefreshFiveHourQuota: candidate.autoRefreshFiveHourQuota === true,
        claudeEnabled,
        geminiEnabled,
      };
    })(),
  };
}

export function syncDailyBudgetToSuggestion(
  preferences: WidgetPreferences,
  usageDay: string,
  suggestedPercent: number,
): WidgetPreferences | null {
  if (!safeUsageDate(usageDay) || !Number.isFinite(suggestedPercent) || preferences.dailyBudgetLocalDate === usageDay) return null;
  return normalizeWidgetPreferences({
    ...preferences,
    dailyBudgetPercent: suggestedPercent,
    dailyBudgetLocalDate: usageDay,
  });
}
