import type { ProviderSnapshot, UsageWindow } from "../types";

export function isCodexPlus(snapshot: ProviderSnapshot): boolean {
  return snapshot.provider === "codex" && ["plus", "chatgpt plus", "chatgpt_plus", "chatgpt-plus"].includes(snapshot.plan?.trim().toLowerCase() ?? "");
}

export function fiveHourWindow(snapshot: ProviderSnapshot): UsageWindow | null {
  const window = snapshot.shortWindow;
  if (window?.windowSeconds !== 18_000) return null;
  const remaining = window.remainingPercent;
  return Number.isFinite(remaining) && remaining >= 0 && remaining <= 100 ? window : null;
}

export function fiveHourRemaining(snapshot: ProviderSnapshot): number | null {
  const window = fiveHourWindow(snapshot);
  return window?.remainingPercent ?? null;
}
