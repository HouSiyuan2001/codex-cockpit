import { describe, expect, it } from "vitest";
import type { ClaudeDailyUsage, ClaudeModelUsage } from "../types";
import type { SharedProviderUsage } from "./claudeUsageRows";
import type { DailyModelUsage, TokeiUsage } from "./tokeiUsage";
import { buildWeeklyPersonCosts } from "./weeklyPersonCosts";

const now = new Date("2026-12-09T12:00:00+08:00");
const resetsAt = {
  claude: "2026-12-14T12:00:00+08:00",
  gemini: "2026-12-15T09:00:00+08:00",
  "gemini-shared": "2026-12-16T08:00:00+08:00",
};
const groups: TokeiUsage = {
  fetchedAt: now.toISOString(),
  status: "ready",
  warnings: [],
  projectBreakdownAvailable: true,
  defaultGroupId: "a",
  groups: [
    { id: "a", name: "成员甲", deviceIds: ["mac-a", "pc-a"] },
    { id: "b", name: "成员乙", deviceIds: ["mac-b", "mac-a"] },
  ],
  devices: [],
};
function day(localDate: string, prices: Record<string, number | null>): ClaudeDailyUsage {
  const models = Object.entries(prices).map(([id, costUsd]): ClaudeModelUsage => ({
    id, name: id, requests: 1, inputTokens: 1000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 100, costUsd,
  }));
  return {
    localDate, requests: models.length, inputTokens: 1000, cacheWriteTokens: 0, cacheReadTokens: 0, outputTokens: 100,
    costUsd: models.reduce((total, model) => total + (model.costUsd ?? 0), 0),
    unpricedRequests: models.filter(model => model.costUsd === null).length,
    models,
  };
}
function report(deviceId: string, claude: ClaudeDailyUsage[], gemini: ClaudeDailyUsage[]): SharedProviderUsage {
  const projection = (days: ClaudeDailyUsage[]) => ({ observedAt: now.toISOString(), latestActivityAt: now.toISOString(), days });
  return { deviceId, deviceName: deviceId, usage: { claude: projection(claude), gemini: projection(gemini) } };
}

describe("weekly quota member costs", () => {
  it("keeps a member who used Codex yesterday but not today in the weekly shares", () => {
    const priced = (estimatedCostUsd: number | null, knownModels: number[] = []): DailyModelUsage => ({
      inputTokens: 100, cachedInputTokens: 0, outputTokens: 50, reasoningTokens: 0, totalTokens: 150,
      estimatedCostUsd, models: knownModels.map(cost => ({
        id: "gpt", name: "GPT", inputTokens: 100, cachedInputTokens: 0, outputTokens: 50,
        reasoningTokens: 0, totalTokens: 150, estimatedCostUsd: cost,
      })),
    });
    const device = (id: string, daily: Record<string, DailyModelUsage>, updatedAt = now.toISOString()) => ({
      id, daily, updatedAt, stale: false, ranges: {},
    });
    const data = { ...groups, devices: [
      device("mac-a", { "2026-12-09": priced(90) }, "2026-12-09T00:00:00Z"),
      device("mac-a", { "2026-12-07": priced(200), "2026-12-08": priced(1), "2026-12-10": priced(200) }),
      device("pc-a", { "2026-12-09": priced(null, [2]) }),
      device("mac-b", { "2026-12-08": priced(1) }, "2026-12-08T15:00:00Z"),
    ] };
    const result = buildWeeklyPersonCosts(data, [], { codex: "2026-12-15T12:00:00+08:00" }, now);
    expect(result.codex?.partial).toBe(true);
    expect(result.codex?.people).toMatchObject([{ id: "a", share: .75 }, { id: "b", share: .25 }]);
  });

  it("uses each quota pool's own reset cycle and only counts each device once", () => {
    const reports = [
      report("mac-a", [day("2026-12-07", { "claude-opus-5-5": 1 })], [
        day("2026-12-07", { "gemini-4-carbon": 80 }),
        day("2026-12-08", { "gemini-4-carbon": 1, "claude-opus-5-5": 80 }),
        day("2026-12-09", { "gpt-oss-120b": 3 }),
        day("2026-12-10", { "gemini-4-carbon": 100 }),
      ]),
      report("pc-a", [day("2026-12-08", { "claude-opus-5-5": 2 })], []),
      report("mac-b", [day("2026-12-09", { "claude-opus-5-5": 1 })], [
        day("2026-12-09", { "gemini-4-carbon": 3, "claude-opus-5-5": 1 }),
      ]),
    ];
    const result = buildWeeklyPersonCosts(groups, reports, resetsAt, now, { a: "#123456" });
    expect(result.claude?.people).toMatchObject([{ id: "a", color: "#123456", share: .75 }, { id: "b", share: .25 }]);
    expect(result.gemini?.people).toMatchObject([{ id: "a", color: "#123456", share: .25 }, { id: "b", share: .75 }]);
    expect(result["gemini-shared"]?.people).toMatchObject([{ id: "a", color: "#123456", share: .75 }, { id: "b", share: .25 }]);
  });

  it("marks unpriced data and keeps costs from unassigned devices visible in gray", () => {
    const reports = [
      report("unassigned", [], [day("2026-12-09", { "gemini-4-carbon": 2, "gemini-unknown": null })]),
      report("mac-b", [], [day("2026-12-09", { "gemini-4-carbon": 2 })]),
    ];
    const result = buildWeeklyPersonCosts(groups, reports, resetsAt, now);
    expect(result.gemini?.partial).toBe(true);
    expect(result.gemini?.people.find(person => person.unassigned)).toMatchObject({ share: .5, color: "#929baa" });
    expect(result["gemini-shared"]).toBeUndefined();
  });

  it("leaves the original ring for expired, unknown, or unpriced windows", () => {
    const reports = [report("mac-a", [day("2026-12-09", { "claude-opus-5-5": 2 })], [
      day("2026-12-09", { "gemini-unknown": null, "gpt-oss-120b": 2 }),
    ])];
    expect(buildWeeklyPersonCosts(groups, reports, {
      claude: now.toISOString(), gemini: resetsAt.gemini, "gemini-shared": "1970-01-01T00:00:00Z",
    }, now)).toEqual({});
    expect(buildWeeklyPersonCosts(groups, reports, { claude: null, gemini: null, "gemini-shared": null }, now)).toEqual({});
  });
});
