import type { ClaudeQuota, ClaudeQuotaWindow, CockpitMode, Language, SharedClaudeQuota } from "../types";

export const COCKPIT_MODES: readonly CockpitMode[] = ["codex", "claude", "ai"];

export function normalizeCockpitMode(value: unknown, geminiEnabled = false): CockpitMode {
  if (value === "gemini") return geminiEnabled ? "gemini" : "codex";
  return value === "claude" || value === "ai" ? value : "codex";
}

export function nextCockpitMode(mode: CockpitMode): CockpitMode {
  return COCKPIT_MODES[(COCKPIT_MODES.indexOf(mode) + 1) % COCKPIT_MODES.length];
}

function remaining(window: ClaudeQuotaWindow | null | undefined): number | null {
  if (!window || !Number.isFinite(window.usedPercent)) return null;
  return Math.round(Math.max(0, Math.min(100, 100 - window.usedPercent)) * 10) / 10;
}

export interface ClaudeCockpitView {
  quotaStatus: ClaudeQuota["status"];
  quotaMessage: string | null;
  observedAt?: string | null;
  loginExpired?: boolean;
  usingSharedQuota: boolean;
  plan: string | null;
  weeklyRemaining: number | null;
  weeklyResetsAt: string | null;
  fiveHourUsed: number | null;
  fiveHourResetsAt: string | null;
  fiveHourAwaitingRefresh: boolean;
  opusWeeklyRemaining: number | null;
}

export function mayUseSharedClaudeQuota(quota: ClaudeQuota | null): boolean {
  return quota?.status === "signed_out" || quota?.status === "unavailable" || quota?.status === "stale";
}

export function buildClaudeCockpitView(quota: ClaudeQuota | null, now = new Date(), shared: SharedClaudeQuota | null = null): ClaudeCockpitView {
  const localReadable = quota?.status === "ok" || quota?.status === "stale";
  const localObserved = Date.parse(quota?.observedAt ?? "");
  // Keep both windows from one observation. A healthy local account takes priority.
  const fallback = shared && mayUseSharedClaudeQuota(quota) && (
    !localReadable || !Number.isFinite(localObserved) || Date.parse(shared.quota.observedAt) > localObserved
  ) ? shared.quota : null;
  const source = fallback ?? (localReadable ? quota : null);
  const fiveHour = source?.fiveHour;
  const fiveHourAwaitingRefresh = Date.parse(fiveHour?.resetsAt ?? "") <= now.getTime();
  const fiveHourUsedPercent = fiveHourAwaitingRefresh ? undefined : fiveHour?.usedPercent;
  const week = source?.sevenDay;
  const weeklyRemaining = Date.parse(week?.resetsAt ?? "") <= now.getTime() ? null : remaining(week);
  return {
    quotaStatus: quota?.status ?? "loading",
    quotaMessage: quota?.message ?? null,
    observedAt: source?.observedAt ?? null,
    loginExpired: (quota?.status === "signed_out" || quota?.status === "stale") && Boolean(quota.message?.includes("login expired")),
    usingSharedQuota: fallback !== null,
    plan: fallback ? null : quota?.plan ?? null,
    weeklyRemaining,
    weeklyResetsAt: week?.resetsAt ?? null,
    fiveHourUsed: fiveHourUsedPercent !== undefined && Number.isFinite(fiveHourUsedPercent)
      ? Math.round(Math.max(0, Math.min(100, fiveHourUsedPercent)) * 10) / 10
      : null,
    fiveHourResetsAt: fiveHourAwaitingRefresh ? null : fiveHour?.resetsAt ?? null,
    fiveHourAwaitingRefresh,
    opusWeeklyRemaining: localReadable && !fallback ? remaining(quota?.sevenDayOpus) : null,
  };
}

export function claudeQuotaMessage(view: ClaudeCockpitView, language: Language): string {
  if (view.quotaStatus === "loading") return language === "en" ? "Reading Claude quota" : "正在读取 Claude 额度";
  if (view.quotaStatus === "signed_out" || view.loginExpired) {
    return view.quotaMessage?.includes("expired")
      ? (language === "en" ? "Claude Code login expired" : "Claude Code 登录已过期")
      : (language === "en" ? "Claude Code login not found" : "未找到 Claude Code 登录");
  }
  return language === "en" ? "Claude quota unavailable" : "未读取到 Claude 额度";
}
