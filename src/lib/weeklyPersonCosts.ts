import type { SharedProviderUsage } from "./claudeUsageRows";
import { groupColors, type DailyPersonCosts } from "./dailyPersonCosts";
import { usageGroupsWithUnassigned, type TokeiDevice, type TokeiUsage } from "./tokeiUsage";
import { localDateKey } from "./usageDay";

export type WeeklyQuotaPool = "codex" | "claude" | "gemini" | "gemini-shared";
export type WeeklyPersonCosts = Partial<Record<WeeklyQuotaPool, DailyPersonCosts>>;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function antigravityPool(modelId: string): "gemini" | "gemini-shared" | null {
  const id = modelId.toLowerCase();
  if (id.startsWith("gemini-")) return "gemini";
  if (/^(?:claude-|gpt-|openai\/gpt-)/.test(id)) return "gemini-shared";
  return null;
}

function codexWeeklyCost(device: TokeiDevice, firstDay: string, lastDay: string) {
  let known = 0;
  let partial = device.stale || Boolean(device.collectionPartial || device.timeZonePending);
  for (const [date, day] of Object.entries(device.daily)) {
    if (date < firstDay || date > lastDay) continue;
    if (day.estimatedCostUsd !== null && Number.isFinite(day.estimatedCostUsd) && day.estimatedCostUsd >= 0) {
      known += day.estimatedCostUsd;
    } else {
      partial = true;
      for (const model of day.models) {
        if (model.estimatedCostUsd !== null && Number.isFinite(model.estimatedCostUsd) && model.estimatedCostUsd >= 0) {
          known += model.estimatedCostUsd;
        }
      }
    }
  }
  return { known, partial };
}

/** Estimate the composition of used quota from the shared space's priced daily totals. */
export function buildWeeklyPersonCosts(
  data: TokeiUsage | null,
  reports: SharedProviderUsage[],
  resetsAt: Partial<Record<WeeklyQuotaPool, string | null>>,
  now: Date,
  overrides: Record<string, string> = {},
): WeeklyPersonCosts {
  if (!data?.groups.length) return {};
  const codexDevices = new Map<string, TokeiDevice>();
  if (resetsAt.codex) {
    for (const device of data.devices) {
      const previous = codexDevices.get(device.id);
      if (!previous || Date.parse(device.updatedAt ?? "") > (Date.parse(previous.updatedAt ?? "") || 0)) {
        codexDevices.set(device.id, device);
      }
    }
  }
  // Include provider-only devices even if they have never uploaded a Codex report.
  const groups = usageGroupsWithUnassigned(data.groups, [...codexDevices.keys(), ...reports.map(report => report.deviceId)]);
  const configuredIds = new Set(data.groups.map(group => group.id));
  const colors = groupColors([...configuredIds], overrides);
  const reportByDevice = new Map(reports.map(report => [report.deviceId, report.usage]));
  const lastDay = localDateKey(now);
  const output: WeeklyPersonCosts = {};
  for (const pool of ["codex", "claude", "gemini", "gemini-shared"] as const) {
    const reset = Date.parse(resetsAt[pool] ?? "");
    const start = reset - WEEK_MS;
    if (!(start <= now.getTime() && now.getTime() < reset)) continue;
    const firstDay = localDateKey(new Date(start));
    const provider = pool === "claude" ? "claude" : "gemini";
    let partial = data.status !== "ready";
    const people = groups.flatMap(group => {
      let cost = 0;
      for (const id of group.deviceIds) {
        if (pool === "codex") {
          const device = codexDevices.get(id);
          if (device) {
            const result = codexWeeklyCost(device, firstDay, lastDay);
            cost += result.known;
            partial ||= result.partial;
          }
          continue;
        }
        const report = reportByDevice.get(id)?.[provider];
        if (!report || !(Date.parse(report.observedAt) > start)) continue;
        for (const day of report.days) {
          if (day.localDate < firstDay || day.localDate > lastDay) continue;
          for (const model of day.models) {
            if (provider === "gemini") {
              const modelPool = antigravityPool(model.id);
              if (modelPool === null) partial = true;
              if (modelPool !== pool) continue;
            }
            if (model.costUsd === null || !Number.isFinite(model.costUsd) || model.costUsd < 0) {
              partial = true;
              continue;
            }
            cost += model.costUsd;
          }
          if (provider === "claude" && day.unpricedRequests > 0) partial = true;
        }
      }
      const unassigned = !configuredIds.has(group.id);
      return cost > 0 ? [{ id: group.id, name: group.name, cost, color: unassigned ? "#929baa" : colors.get(group.id)!, unassigned }] : [];
    }).sort((a, b) => a.id.localeCompare(b.id));
    const total = people.reduce((sum, person) => sum + person.cost, 0);
    if (total > 0) {
      output[pool] = { people: people.map(person => ({ ...person, share: person.cost / total })), partial };
    }
  }
  return output;
}
