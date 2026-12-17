import { describe, expect, it } from "vitest";
import { buildClaudeCockpitView, claudeQuotaMessage, nextCockpitMode, normalizeCockpitMode } from "./claudeCockpit";
import { normalizeWidgetPreferences } from "./preferences";
import type { ClaudeQuota } from "../types";

// 2026-11-10 20:00 in Asia/Shanghai.
const now = new Date("2026-11-10T12:00:00Z");

const quota = (overrides: Partial<ClaudeQuota> = {}): ClaudeQuota => ({
  status: "ok",
  fiveHour: { usedPercent: 38, resetsAt: "2026-11-10T14:30:00Z" },
  sevenDay: { usedPercent: 57.2, resetsAt: "2026-11-13T08:00:00Z" },
  sevenDayOpus: { usedPercent: 12, resetsAt: null },
  sevenDaySonnet: null,
  plan: "max",
  observedAt: now.toISOString(),
  message: null,
  ...overrides,
});

describe("cockpit mode", () => {
  it("cycles Codex, Claude and AI and keeps legacy preferences on Codex", () => {
    expect(nextCockpitMode("codex")).toBe("claude");
    expect(nextCockpitMode("claude")).toBe("ai");
    expect(nextCockpitMode("ai")).toBe("codex");
    expect(normalizeCockpitMode("gemini")).toBe("codex");
    expect(normalizeCockpitMode("gemini", true)).toBe("gemini");
    expect(normalizeWidgetPreferences({ language: "en" }).cockpitMode).toBe("codex");
    expect(normalizeWidgetPreferences({ cockpitMode: "ai" }).cockpitMode).toBe("ai");
    expect(normalizeWidgetPreferences({ cockpitMode: "ai" }).claudeEnabled).toBe(true);
    expect(normalizeWidgetPreferences({ language: "en" }).claudeEnabled).toBe(false);
    expect(normalizeWidgetPreferences({ language: "en" }).geminiEnabled).toBe(false);
  });
});

describe("Claude quota view", () => {
  it("keeps the original timestamp and login action after the short window ends offline", () => {
    const view = buildClaudeCockpitView(quota({ status: "stale", message: "Claude Code login expired." }), new Date("2026-11-10T15:00:00Z"));
    expect(view.observedAt).toBe(now.toISOString());
    expect(view.loginExpired).toBe(true);
    expect(view.weeklyRemaining).toBe(42.8);
    expect(view.fiveHourUsed).toBeNull();
    expect(claudeQuotaMessage(view, "en")).toContain("expired");
  });

  it("shows weekly remaining and 5-hour used from the official limits", () => {
    const view = buildClaudeCockpitView(quota(), now);
    expect(view.weeklyRemaining).toBe(42.8);
    expect(view.fiveHourUsed).toBe(38);
    expect(view.opusWeeklyRemaining).toBe(88);
    expect(view.weeklyResetsAt).toBe("2026-11-13T08:00:00Z");
  });

  it("keeps the last good figures when stale and hides them when signed out", () => {
    expect(buildClaudeCockpitView(quota({ status: "stale", message: "Network unavailable." }), now).weeklyRemaining).toBe(42.8);
    const signedOut = buildClaudeCockpitView(quota({ status: "signed_out", message: "Claude Code login expired. Open Claude Code to refresh it." }), now);
    expect(signedOut.weeklyRemaining).toBeNull();
    expect(signedOut.fiveHourUsed).toBeNull();
    expect(claudeQuotaMessage(signedOut, "zh-CN")).toBe("Claude Code 登录已过期");
    expect(claudeQuotaMessage(buildClaudeCockpitView(null, now), "zh-CN")).toBe("正在读取 Claude 额度");
  });

  it("hides a spent window when its reset is due until a fresh reading arrives", () => {
    const elapsed = buildClaudeCockpitView(quota({ fiveHour: { usedPercent: 100, resetsAt: now.toISOString() } }), now);
    expect(elapsed.fiveHourUsed).toBeNull();
    expect(elapsed.fiveHourAwaitingRefresh).toBe(true);
    expect(elapsed.weeklyRemaining).toBe(42.8);
  });

  it.each(["ok", "stale"] as const)("drops %s weekly figures after their reset", (status) => {
    const view = buildClaudeCockpitView(quota({
      status, sevenDay: { usedPercent: 42, resetsAt: now.toISOString() },
    }), now);
    expect(view.weeklyRemaining).toBeNull();
    expect(view.weeklyResetsAt).toBe(now.toISOString());
    expect(view.fiveHourUsed).toBe(38);
  });

  it("prefers a newer coherent shared snapshot over a stale local cache", () => {
    const current = quota({ fiveHour: { usedPercent: 0, resetsAt: null } });
    const shared = { deviceId: "source", deviceName: "Mac", quota: {
      observedAt: now.toISOString(), fiveHour: current.fiveHour, sevenDay: current.sevenDay,
    } };
    const staleLocal = quota({
      status: "stale",
      fiveHour: null,
      sevenDay: { usedPercent: 0, resetsAt: current.sevenDay!.resetsAt },
      observedAt: "2026-11-10T11:50:00Z",
    });
    const actual = buildClaudeCockpitView(staleLocal, now, shared);
    expect(actual).toMatchObject({ usingSharedQuota: true, weeklyRemaining: 42.8, fiveHourUsed: 0 });
    expect(buildClaudeCockpitView({ ...staleLocal, observedAt: now.toISOString() }, now, shared)).toMatchObject({
      usingSharedQuota: false, weeklyRemaining: 100, fiveHourUsed: null,
    });
    expect(buildClaudeCockpitView({ ...staleLocal, status: "ok" }, now, shared).usingSharedQuota).toBe(false);
  });

  it("uses synced quota only as a fallback and drops synced figures after their reset", () => {
    const shared = { deviceId: "mac", deviceName: "Mac", quota: {
      observedAt: now.toISOString(),
      fiveHour: { usedPercent: 28, resetsAt: now.toISOString() },
      sevenDay: { usedPercent: 42, resetsAt: now.toISOString() },
    } };
    expect(buildClaudeCockpitView(quota(), now, shared).weeklyRemaining).toBe(42.8);
    const fallback = buildClaudeCockpitView(quota({ status: "signed_out" }), now, shared);
    expect(fallback).toMatchObject({
      weeklyRemaining: null, weeklyResetsAt: now.toISOString(), fiveHourUsed: null, fiveHourAwaitingRefresh: true,
    });
  });
});
