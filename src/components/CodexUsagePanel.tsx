import { unifiedUsage } from "../lib/unifiedUsage";
import { useEffect, useMemo, useRef, useState } from "react";
import { GearSix } from "@phosphor-icons/react";
import { isTauri } from "../lib/bridge";
import { getProjectUsage, getTokeiUsage } from "../lib/tokeiBridge";
import { aggregateGroupUsage, aggregateGlobalUsage, aggregateProjectUsage, aggregateSyncedTaskUsage, formatTokens, metricValue, reconcileTaskUsage, type AggregatedTaskUsage, type UsageMetrics, type UsageMetric, type ProjectUsageSnapshot, type ModelUsage, type TokeiUsage } from "../lib/tokeiUsage";
import { UsageChart, usageColor, usageRankColor } from "./UsageChart";
import { modelUsageColors, UNRANKED_MODEL_COLOR } from "../lib/modelUsageColors";
import { TaskUsageRow } from "./TaskUsageRow";
import { PeerTaskStatus } from "./PeerTaskStatus";
import { UsageCalendar } from "./UsageCalendar";
import { UsageGroupSelect } from "./UsageGroupSelect";
import { CustomTaskStatistics } from "./CustomTaskStatistics";
import { DailyUsageTrend } from "./DailyUsageTrend";
import { LocalUsageSourceSettings } from "./LocalUsageSourceSettings";
import { newestDevices, rangeLabel, tasksInRange, usageInRange } from "../lib/usageCalendar";
import { addClaudeMetrics, aggregateClaudeRows, claudeTaskAsCodexTask, claudeUsageDevice, combineProviderUsage, type SharedProviderUsage } from "../lib/claudeUsageRows";
import type { ClaudeUsageReport } from "../types";

import { DEFAULT_USAGE_TIME_SELECTION, USAGE_PERIODS, type UsageTimeSelection, type UsageTimeSelectionBinding } from "../lib/usageTimeSelection";

const periodLabel = (period: UsageTimeSelection["period"], zh: boolean) => ({ today: zh ? "今日" : "Today", "7d": zh ? "近 7 天" : "Last 7 days", "30d": zh ? "近 30 天" : "Last 30 days", all: zh ? "全部时间" : "All time" })[period];
const costLabel = (value: number | null, zh: boolean) => value === null ? (zh ? "暂无估算" : "Estimate unavailable") : `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function ModelRow({ model, max, zh, color, metric, total }: { model: ModelUsage; max: number; zh: boolean; color: string; metric: UsageMetric; total: number }) {
  const value = metricValue(model, metric);
  return <details className="usage-row">
    <summary>
      <span className="usage-row-name"><i className="usage-color-key" style={{ background: color }} />{model.name}</span>
      <strong>{metric === "cost" ? costLabel(value, zh) : formatTokens(model.totalTokens, zh)}
        {metric === "cost" && value !== null && total > 0 && <small className="usage-share">{(value / total * 100).toFixed(1)}%</small>}
        {metric === "cost" && model.costIncomplete && value !== null && <small className="usage-share">{zh ? "仅已知金额" : "Known amount only"}</small>}
      </strong>
      <span className="usage-bar" aria-hidden="true"><i style={{ background: color, width: `${max && value !== null ? Math.min(100, value / max * 100) : 0}%` }} /></span>
    </summary>
    <dl className="usage-metric-details">
      <div><dt>{zh ? "输入（非缓存）" : "Input (uncached)"}</dt><dd>{formatTokens(model.inputTokens, zh)}</dd></div>
      <div><dt>{zh ? "缓存输入" : "Cached input"}</dt><dd>{formatTokens(model.cachedInputTokens, zh)}</dd></div>
      <div><dt>{zh ? "输出" : "Output"}</dt><dd>{formatTokens(model.outputTokens, zh)}</dd></div>
      <div><dt>{zh ? "估算成本" : "Estimated cost"}</dt><dd>{costLabel(model.estimatedCostUsd, zh)}</dd></div>
    </dl>
  </details>;
}

export function CodexUsagePanel({ zh, initialUsage = null, onOpenSettings = () => undefined, calendarOpen, onCalendarOpenChange, calendarPortalTarget, timeSelection, combined = false, sharedUsage = [], claudeEnabled = false, geminiEnabled = false, claudeReport = null, geminiReport = null }: { zh: boolean; initialUsage?: TokeiUsage | null; onOpenSettings?: () => void; calendarOpen?: boolean; onCalendarOpenChange?: (open: boolean) => void; calendarPortalTarget?: HTMLElement | null; timeSelection?: UsageTimeSelectionBinding; combined?: boolean; sharedUsage?: SharedProviderUsage[]; claudeEnabled?: boolean; geminiEnabled?: boolean; claudeReport?: ClaudeUsageReport | null; geminiReport?: ClaudeUsageReport | null }) {
  const [data, setData] = useState<TokeiUsage | null>(initialUsage);
  const [error, setError] = useState(false);
  const [groupId, setGroupId] = useState<string | null>(initialUsage?.localGroupId ?? null);
  const [global, setGlobal] = useState(!initialUsage?.localGroupId);
  const [metric, setMetric] = useState<UsageMetric>("tokens");
  const localTimeSelection = useState(DEFAULT_USAGE_TIME_SELECTION);
  const [{ period, dateRange }, setTimeSelection] = timeSelection ?? localTimeSelection;
  const [view, setView] = useState<"tasks" | "models" | "projects" | "users">("tasks");
  const [projects, setProjects] = useState<ProjectUsageSnapshot | null>(null);
  const [projectError, setProjectError] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const mounted = useRef(false);
  const scopeInitialized = useRef(false);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    let busy = false;
    async function refresh() {
      if (busy || !active) return;
      busy = true;
      try {
        const next = await getTokeiUsage();
        if (active) {
          setData(next); setError(false);
          if (!scopeInitialized.current) {
            setGroupId(next.localGroupId ?? null);
            setGlobal(!next.localGroupId);
            scopeInitialized.current = true;
          } else {
            setGroupId((current) => next.groups.some((group) => group.id === current) ? current : next.localGroupId ?? null);
          }
        }
      } catch { if (active) setError(true); } finally { busy = false; }
    }
    void refresh();
    const timer = window.setInterval(() => { if (document.visibilityState !== "hidden") void refresh(); }, 30000);
    const sourceChanged = () => { void refresh(); };
    window.addEventListener("codex-source-changed", sourceChanged);
    return () => { active = false; mounted.current = false; window.clearInterval(timer); window.removeEventListener("codex-source-changed", sourceChanged); };
  }, []);

  const unified = useMemo(() => data && unifiedUsage(data, projects), [data, projects]);
  const liveData = unified?.data ?? null;
  const scopedData = useMemo(() => liveData && dateRange ? usageInRange(liveData, dateRange) : liveData, [liveData, dateRange]);
  const scopedProjects = useMemo(() => unified && dateRange ? tasksInRange(unified.projects, dateRange) : unified?.projects ?? null, [unified, dateRange]);
  const selectedPeriod = dateRange ? "all" : period;
  const all = useMemo(() => scopedData ? aggregateGlobalUsage(scopedData, selectedPeriod) : null, [scopedData, selectedPeriod]);
  const summary = useMemo(() => global ? all : scopedData ? aggregateGroupUsage(scopedData, groupId, selectedPeriod) : null, [scopedData, groupId, selectedPeriod, global, all]);
  const fullDevices = useMemo(() => {
    if (!liveData) return [];
    const ids = new Set(global ? [...liveData.devices.map(device => device.id), ...liveData.groups.flatMap(group => group.deviceIds)] : liveData.groups.find(group => group.id === groupId)?.deviceIds ?? []);
    const available = new Map(newestDevices(liveData.devices).map(device => [device.id, device]));
    // A configured peer with no snapshot is unknown, not silently absent from historical coverage.
    return [...ids].map(id => available.get(id) ?? { id, updatedAt: null, stale: true, collectionPartial: true, daily: {}, ranges: {} });
  }, [liveData, global, groupId]);
  useEffect(() => {
    let active = true;
    let busy = false;
    let timer: number | undefined;
    async function refresh() {
      if (busy || !active) return;
      busy = true;
      let delay = 60000;
      try {
        const next = await getProjectUsage();
        if (active) { setProjects(next); setProjectError(false); }
        if (next.warnings.includes("scan_limit")) delay = 1500;
      }
      catch (error) {
        if (String(error) === "collector_busy") delay = 1500;
        else if (active) setProjectError(true);
      }
      finally { busy = false; if (active) timer = window.setTimeout(() => { void refresh(); }, delay); }
    }
    void refresh();
    const sourceChanged = () => { window.clearTimeout(timer); void refresh(); };
    window.addEventListener("codex-source-changed", sourceChanged);
    return () => { active = false; window.clearTimeout(timer); window.removeEventListener("codex-source-changed", sourceChanged); };
  }, []);
  const localScope = useMemo(() => global
    ? { groups: [{ id: "global", name: "global", deviceIds: summary?.devices.map(device => device.id) ?? [] }], defaultGroupId: "global" }
    : liveData, [liveData, global, summary]);
  const localScopeId = global ? "global" : groupId;
  const projectRows = useMemo(() => scopedProjects && localScope ? aggregateProjectUsage(scopedProjects, localScope, localScopeId, selectedPeriod) : [], [scopedProjects, localScope, localScopeId, selectedPeriod]);
  const taskUsage = useMemo(() => scopedProjects && localScope ? aggregateSyncedTaskUsage(scopedProjects, localScope, localScopeId, selectedPeriod) : null, [scopedProjects, localScope, localScopeId, selectedPeriod]);
  const localSummary = useMemo(() => {
    if (!projects?.deviceId || !scopedData || !taskUsage?.localIncluded) return null;
    return aggregateGroupUsage({ ...scopedData, groups: [{ id: "__local_task_device", name: "local", deviceIds: [projects.deviceId] }] }, "__local_task_device", selectedPeriod);
  }, [projects, scopedData, taskUsage, selectedPeriod]);
  const taskReconciliation = useMemo(() => summary && localSummary && taskUsage ? reconcileTaskUsage(summary, localSummary, taskUsage.localAttributed) : null, [summary, localSummary, taskUsage]);
  // Presentation only: partial known amounts participate in ranking and the donut.
  // Keep the original task ledger above unchanged for strict reconciliation.
  const displayTasks = useMemo(() => view === "tasks" ? taskUsage?.rows.map(task => ({ ...task, estimatedCostUsd: task.estimatedCostUsd ?? task.knownCostUsd ?? null })) ?? [] : [], [taskUsage, view]);
  const includeLocal = global || Boolean(projects?.deviceId && data?.groups.find(item => item.id === groupId)?.deviceIds.includes(projects.deviceId));
  const peerReports = useMemo(() => sharedUsage.filter(peer =>
    global || data?.groups.find(group => group.id === groupId)?.deviceIds.includes(peer.deviceId),
  ), [sharedUsage, global, data, groupId]);
  const providerSources = useMemo(() => [
    { provider: "claude", enabled: combined && (claudeEnabled || Boolean(claudeReport)), report: claudeReport },
    { provider: "gemini", enabled: combined && (geminiEnabled || Boolean(geminiReport)), report: geminiReport },
  ] as const, [combined, claudeEnabled, geminiEnabled, claudeReport, geminiReport]);
  const providerReports = useMemo(() => providerSources.flatMap(({ provider, enabled, report }) => {
    if (!enabled) return [];
    const peers = peerReports.flatMap(peer => peer.usage[provider] ?? []);
    const merged = combineProviderUsage(includeLocal ? report : null, peers);
    return merged?.status === "ok" ? [{ provider, report: merged }] : [];
  }), [includeLocal, peerReports, providerSources]);
  const untitledTaskName = zh ? "未命名任务" : "Untitled task";
  const localUsage = useMemo(() => providerReports.map(({ provider, report }) => {
    const { rows, summary, projects } = aggregateClaudeRows(report, selectedPeriod, view === "tasks" ? "tasks" : "models", new Date(), dateRange, untitledTaskName);
    return {
      summary,
      rows: view === "tasks" ? rows.map(row => claudeTaskAsCodexTask(row, projects[row.id], provider))
        : view === "models" ? rows.map(row => ({ ...row, id: `${provider}:${row.id}` })) : [],
    };
  }), [providerReports, selectedPeriod, view, dateRange, untitledTaskName]);
  const userRows = useMemo(() => view === "users" ? all?.users.map(user => {
    if (!liveData) return user;
    const groups = liveData.groups;
    const group = groups.find(group => group.id === user.id);
    const inUser = (id: string) => group ? group.deviceIds.includes(id) : !groups.some(group => group.deviceIds.includes(id));
    return providerSources.reduce((row, { provider, enabled, report }) => {
      if (!enabled) return row;
      const peers = peerReports.filter(peer => inUser(peer.deviceId)).flatMap(peer => peer.usage[provider] ?? []);
      const merged = combineProviderUsage(projects?.deviceId && inUser(projects.deviceId) ? report : null, peers);
      return merged?.status === "ok" ? addClaudeMetrics(row, aggregateClaudeRows(merged, selectedPeriod, "models", new Date(), dateRange).summary) : row;
    }, user);
  }) ?? [] : [], [all, liveData, providerSources, peerReports, projects?.deviceId, selectedPeriod, dateRange, view]);
  const historyDevices = useMemo(() => [
    ...fullDevices,
    ...providerReports.map(({ provider, report }) => claudeUsageDevice(report, false, provider)),
  ], [fullDevices, providerReports]);
  const rows = useMemo(() => [
    ...localUsage.flatMap(source => source.rows),
    ...(view === "projects" ? projectRows : view === "users" ? userRows : view === "models" ? summary?.models ?? [] : displayTasks),
  ].sort((a, b) => (metricValue(b, metric) ?? -1) - (metricValue(a, metric) ?? -1) || a.name.localeCompare(b.name)),
  [localUsage, view, projectRows, userRows, summary?.models, displayTasks, metric]);
  const colorIds = useMemo(() => view === "users" ? (all?.users.map(user => user.id) ?? []).sort() : view === "projects" ? [...(projects?.projects.map(project => project.id) ?? [])].sort() : view === "tasks" ? [...(projects?.tasks?.map(task => task.id) ?? [])].sort() : [...new Set(data?.devices.flatMap(device => Object.values(device.daily).flatMap(day => day.models.map(model => model.id))) ?? [])].sort(), [data, projects, view, all]);
  const knownTotal = rows.reduce((sum, row) => sum + (metricValue(row, metric) ?? 0), 0);
  const taskCostIncomplete = rows.some(row => row.estimatedCostUsd === null || row.costIncomplete);
  const mergedSummary = summary && localUsage.reduce((total, source) => ({
    ...addClaudeMetrics(total, source.summary),
    hasData: total.hasData || source.summary.totalTokens > 0,
  }), summary);
  const chartTotal = mergedSummary ? metricValue(mergedSummary, metric) : null;
  const denominator = Math.max(chartTotal ?? 0, metric === "cost" ? summary?.knownCostUsd ?? 0 : 0, knownTotal);
  const unknownCost = metric === "cost" && (chartTotal === null || rows.some(row => row.estimatedCostUsd === null || row.costIncomplete));
  // Match the donut's scope even when switching back to the token view.
  const rowCost = rows.reduce((sum, row) => sum + (row.estimatedCostUsd ?? 0), 0);
  const partialAmount = Math.max(rowCost, view === "tasks" || localUsage.length ? 0 : summary?.knownCostUsd ?? 0);
  const hasPartialCost = mergedSummary?.estimatedCostUsd == null && partialAmount > 0;
  const displayedCost = mergedSummary?.estimatedCostUsd ?? (hasPartialCost ? partialAmount : null);
  const costTitle = hasPartialCost ? (zh ? "已知成本" : "Known cost") : (zh ? "估算成本" : "Estimated cost");
  const totalCostUnavailable = metric === "cost" && Boolean(mergedSummary?.hasData) && displayedCost === null;
  const incompleteModels = summary?.models
    .filter(model => model.totalTokens > 0 && (model.estimatedCostUsd === null || model.costIncomplete))
    .map(model => model.name) ?? [];
  const modelNote = incompleteModels.length
    ? (zh ? "以下模型有部分或全部用量未计价：" : "Models with unpriced usage: ") + incompleteModels.join(zh ? "、" : ", ")
    : undefined;
  const summaryOnly = Boolean(dateRange || summary?.rangeDeviceIds.length || localUsage.length);
  const donut = view === "tasks" || (view === "models" || view === "users") && (period === "today" || view === "users" || summaryOnly);
  const toggleMetric = () => setMetric(current => current === "tokens" ? "cost" : "tokens");
  const visibleRows = showAll ? rows : rows.slice(0, 5);
  const taskColors = Object.fromEntries(visibleRows.map((row, rank) => [row.id, usageRankColor(rank, visibleRows.length)]));
  // Claude model names have no GPT generation; rank colors keep both providers distinguishable.
  const modelColors = view === "models" ? (localUsage.length ? Object.fromEntries(visibleRows.map((row, rank) => [row.id, usageRankColor(rank, visibleRows.length)])) : modelUsageColors(visibleRows)) : undefined;
  const group = data?.groups.find((item) => item.id === groupId);
  const stale = summary?.devices.some((device) => device.stale) ?? false;
  const partial = Boolean(summary?.missingDeviceIds.length || summary?.unavailablePeriodDeviceIds.length || summary?.incompleteModels || summary?.devices.some(device => device.collectionPartial) || data?.status === "partial");
  const latest = summary?.devices.map((device) => device.updatedAt).filter((date): date is string => Boolean(date)).sort().at(-1);
  const noObservedUsage = Boolean(liveData && !liveData.devices.some(device => Object.keys(device.daily).length || Object.keys(device.ranges).length));
  const localReadUnavailable = projectError || projects?.status === "unavailable";
  const localReadFailureText = projects?.warnings.includes("codex_directory_missing")
    ? (zh ? "找不到 Codex 数据目录，当前显示上次缓存。" : "Codex data folder not found; showing the last cached usage.")
    : projects?.warnings.includes("source_permission_denied")
      ? (zh ? "无法读取 Codex 数据目录，当前显示上次缓存。请检查读取权限。" : "Cannot read the Codex data folder; showing the last cached usage. Check read permissions.")
      : projects?.warnings.includes("no_usage_records")
        ? (zh ? "当前目录没有可统计的记录，已保留上次缓存。" : "No usage records in the current folder; the previous cache is retained.")
        : (zh ? "本机记录刷新失败，当前显示上次缓存。" : "Local records could not be refreshed; showing the last cached usage.");
  const scopeValue = (value: UsageMetrics | null) => metric === "cost" ? costLabel(value?.estimatedCostUsd ?? null, zh) : formatTokens(value?.totalTokens ?? 0, zh);

  if (!data) return <section className="codex-usage-panel"><p className={error ? "usage-error" : "usage-note"} role="status">{error ? (zh ? "暂时无法读取用量，请稍后重试。" : "Usage is unavailable. Try again shortly.") : (zh ? "正在读取用量…" : "Loading usage…")}</p>{error && <LocalUsageSourceSettings zh={zh} compact />}</section>;

  return <section className="codex-usage-panel" aria-label={zh ? (combined ? "AI 用量" : "Codex 用量") : (combined ? "AI usage" : "Codex usage")}>
    <div className="usage-toolbar">
      <UsageGroupSelect zh={zh} groups={data.groups} value={global ? "global" : groupId === null ? "" : `group:${groupId}`} onChange={value => { const isGlobal = value === "global"; setGlobal(isGlobal); if (isGlobal) { setView("users"); setMetric("cost"); } else { setGroupId(value.slice(6) || null); if (view === "users") setView("models"); } setShowAll(false); }} />
      <select aria-label={zh ? "统计时间" : "Usage period"} value={dateRange ? "calendar" : period} onChange={(event) => { setTimeSelection({ period: event.target.value as UsageTimeSelection["period"], dateRange: null }); setShowAll(false); }}>
        {dateRange && <option value="calendar" disabled>{rangeLabel(dateRange)}</option>}
        {USAGE_PERIODS.map((value) => <option key={value} value={value}>{periodLabel(value, zh)}</option>)}
      </select>
      <select aria-label={zh ? "查看方式" : "Usage view"} value={view} onChange={(event) => { setView(event.target.value as typeof view); setShowAll(false); }}>
        {global && <option value="users">{zh ? "按用户" : "By user"}</option>}
        <option value="tasks">{zh ? "按任务" : "By task"}</option><option value="models">{zh ? "按模型" : "By model"}</option>
      </select>
      <UsageCalendar devices={historyDevices} metric={metric} zh={zh} palette={combined ? "ai" : "codex"} selection={dateRange} open={calendarOpen} onOpenChange={onCalendarOpenChange} portalTarget={calendarPortalTarget} onMetricChange={setMetric} onSelect={range => { setTimeSelection({ period, dateRange: range }); setShowAll(false); }} />
      <button type="button" className="usage-settings-button" aria-label={zh ? "打开组员设置" : "Open member settings"} title={zh ? "打开组员设置" : "Open member settings"} onClick={onOpenSettings}><GearSix /></button>
    </div>

    {!noObservedUsage && localReadUnavailable && <div className="usage-note">
      <p role="status">{localReadFailureText}</p>
      <button type="button" className="usage-text-button" onClick={onOpenSettings}>{zh ? "检查 Codex 数据目录" : "Check Codex data folder"}</button>
    </div>}

    {noObservedUsage && (projects || projectError)
      ? <LocalUsageSourceSettings zh={zh} compact noRecords={projects?.warnings.includes("no_usage_records")} />
      : <CustomTaskStatistics key={[global ? "global" : groupId, period, dateRange?.start, dateRange?.end, view, metric].join("|")} rows={taskUsage?.rows ?? []} zh={zh} loading={!projects && !projectError} error={projectError} partial={projects?.status === "partial" || projects?.peerTasks?.some(peer => peer.partial)} periodLabel={dateRange ? rangeLabel(dateRange) : periodLabel(period, zh)} />}

    {view === "tasks" && !projects && !projectError ? <p className="usage-note" role="status">{zh ? "正在读取任务统计…" : "Loading task statistics…"}</p> : !group && !global ? <p className="usage-empty">{zh ? "选择一名组员，或到设置中分配设备。" : "Choose a member, or assign devices in settings."}</p> : <>
        <div className="usage-total">
          {!donut && <>
            <span>{metric === "tokens" ? (zh ? "Token 用量" : "Token usage") : costTitle}</span>
            <strong aria-label={totalCostUnavailable ? costLabel(null, zh) : undefined}>
              {mergedSummary?.hasData && !totalCostUnavailable
                ? metric === "cost" ? costLabel(displayedCost, zh) : formatTokens(mergedSummary.totalTokens, zh)
                : "—"}
            </strong>
          </>}
          <small>{metric === "tokens"
            ? `${costTitle} ${costLabel(displayedCost, zh)}`
            : `${totalCostUnavailable ? `${costLabel(null, zh)} · ` : ""}${mergedSummary?.hasData ? formatTokens(mergedSummary.totalTokens, zh) : "—"} Tokens`}</small>
          <button type="button" className="usage-text-button" onClick={toggleMetric}>{metric === "tokens" ? (zh ? "看成本" : "Costs") : (zh ? "看 Token" : "Tokens")}</button>
          {(view === "tasks" || view === "models") && <small className="usage-inline-status" title={modelNote}>{[
            projects?.warnings.includes("scan_limit") ? (zh ? "补扫中" : "Scanning") : null,
            metric === "cost" && (taskCostIncomplete || hasPartialCost) ? (zh ? "成本不全" : "Partial cost") : null,
            taskReconciliation?.mismatch ? (zh ? "待对账" : "Ledger mismatch") : null,
          ].filter(Boolean).join(" · ")}</small>}
        </div>
        <div className={donut ? `usage-model-today${view === "tasks" ? " usage-task-today" : ""}` : undefined}>
        {view === "tasks" && (mergedSummary?.hasData || rows.length > 0) && <UsageChart rows={rows} total={chartTotal} knownTotal={knownTotal} period={period} devices={[]} ids={[]} zh={zh} metric={metric} onToggle={toggleMetric} tasks colors={taskColors} />}
        {(view === "models" || view === "users") && mergedSummary?.hasData && <UsageChart rows={rows} total={chartTotal} knownTotal={metric === "cost" ? (localUsage.length ? knownTotal : summary?.knownCostUsd) : undefined} period={period} devices={summary?.devices ?? []} ids={colorIds} zh={zh} metric={metric} onToggle={toggleMetric} users={view === "users"} summaryOnly={summaryOnly} colors={modelColors} />}
        <div className="usage-ranking">
          {view === "tasks" ? (visibleRows as AggregatedTaskUsage[]).map((task) => <TaskUsageRow key={task.id} task={task} max={metricValue(rows[0], metric) ?? 0} color={taskColors[task.id]} zh={zh} metric={metric} total={knownTotal} />) : visibleRows.map((model) => <ModelRow key={model.id} model={model as ModelUsage} max={metricValue(rows[0], metric) ?? 0} color={modelColors ? modelColors[model.id] ?? UNRANKED_MODEL_COLOR : usageColor(model.id, colorIds)} zh={zh} metric={metric} total={view === "projects" ? knownTotal : denominator} />)}
          {!rows.length && <p className="usage-empty">{view === "tasks" ? projectError ? (zh ? "任务统计暂不可用。" : "Task statistics unavailable.") : !projects ? (zh ? "正在读取任务统计…" : "Loading task statistics…") : (zh ? "这段时间暂无可归属的任务记录。" : "No attributed task records in this period.") : view === "projects" ? projectError ? (zh ? "项目统计暂不可用。" : "Project statistics unavailable.") : !projects ? (zh ? "正在读取本机项目统计…" : "Loading local project statistics…") : !projects.deviceId || !(global ? summary?.devices.some(device => device.id === projects.deviceId) : group?.deviceIds.includes(projects.deviceId)) ? (zh ? "此分组未包含本机，暂无项目明细。" : "This group does not include this device.") : (zh ? "这段时间暂无可归属的项目记录。" : "No attributed project records in this period.") : (zh ? "这段时间暂无模型用量记录。" : "No model usage recorded in this period.")}</p>}
          {view === "tasks" && projects && scopedProjects && <PeerTaskStatus source={projects} scopedSource={scopedProjects} deviceIds={fullDevices.map(device => device.id)} period={selectedPeriod} zh={zh}
            onShowHistory={() => { setTimeSelection({ period: "all", dateRange: null }); setShowAll(true); }}
            onShowAllMembers={() => { setGlobal(true); setView("tasks"); setShowAll(false); }} />}
          {rows.length > 5 && <button type="button" className="usage-text-button" onClick={() => setShowAll((value) => !value)}>{showAll ? (zh ? "收起" : "Show less") : (zh ? `其余 ${rows.length - 5} 项` : `${rows.length - 5} more`)}</button>}
        </div>
        </div>
    </>}
    {(!noObservedUsage || providerReports.length > 0) && <DailyUsageTrend devices={historyDevices} metric={metric} zh={zh} anchorDate={dateRange?.end} resetKey={global ? "global" : groupId} />}
    {(error || stale || partial) && <p className="usage-note" role="status">{error ? (zh ? "刷新失败 · 上次快照" : "Refresh failed · Last snapshot") : stale ? (zh ? "含离线快照" : "Includes offline snapshots") : (zh ? "部分数据缺失" : "Partial data")}</p>}
    <footer className="usage-footer"><span>{!isTauri() ? (zh ? "示例数据" : "Sample data") : latest ? `${zh ? "数据更新" : "Data updated"} ${new Date(latest).toLocaleTimeString(zh ? "zh-CN" : "en-US", { hour: "2-digit", minute: "2-digit" })}` : !summary ? (zh ? "尚未选择分组" : "No group selected") : (zh ? "尚无用量记录" : "No usage records yet")}</span>
        <details className="usage-explanation"><summary>{zh ? "统计说明" : "Usage details"}</summary><div>
        <p>{zh ? "模型与任务视图来自同一份明细快照；补扫期间均显示已扫描部分。缺少任务明细的日汇总列为未归属任务，旧范围汇总仅用于日期边界完全匹配的查询。跨设备统计统一使用中国时区（Asia/Shanghai）。Token 与金额按自然日，额度计划按凌晨 4 点换日。旧版设备需升级并完整重扫；尚未校准的旧缓存保留为部分数据。" : "Model and task views share one detail snapshot, including scan prefixes. Summary-only devices are explicitly unattributed; legacy ranges require exact date bounds. Cross-device statistics use China time (Asia/Shanghai). Token and cost days start at midnight; quota-plan days start at 04:00. Older devices need an update and full rescan; pending legacy caches remain partial."}</p>
        {modelNote && <p className="usage-note">{modelNote}</p>}
        {unknownCost && <p className="usage-note">{zh ? "成本不完整 · 占比仅计已知金额" : "Incomplete costs · Shares use known amounts only"}</p>}
        {projects?.pricingSource === "bundled-catalog" && <p>{zh ? "使用 App 自带的参考价格，不需要云同步或旧配置。按标准 API 文本价格估算，不是订阅扣费。" : "Using the app's built-in reference prices, without cloud sync or legacy setup. Standard API-equivalent text estimates, not subscription charges."}{projects.pricingUpdatedAt ? ` ${zh ? "价格核对日期" : "Prices checked"}: ${projects.pricingUpdatedAt}` : ""}</p>}
        {projects?.warnings.includes("missing_model_price") && <p className="usage-note">{zh ? "部分模型没有可确认的价格：Token 已记录，未知金额不按 $0 计算。" : "Some models have no verified price: tokens are recorded, and unknown costs are not counted as $0."}</p>}
        {projects?.warnings.includes("cost_context_unavailable") && <p className="usage-note">{zh ? "部分历史记录缺少可核对的单次用量，无法确定计价档位；已保留 Token，金额暂不估算。" : "Some historical records lack verifiable per-request usage, so the pricing tier is unknown. Tokens are retained; those costs remain unavailable."}</p>}
        {Boolean(summary?.unavailablePeriodDeviceIds.length) && <p className="usage-note">{zh ? `部分设备没有${periodLabel(period, true)}数据。` : `Some devices lack ${periodLabel(period, false).toLowerCase()} data.`}</p>}
        {view === "tasks" && metric === "cost" && taskCostIncomplete && !unknownCost && <p className="usage-note">{zh ? "任务成本不完整 · 占比仅计已知金额" : "Incomplete task costs · Shares use known amounts only"}</p>}
        {view === "projects" && <p className="usage-note">{zh ? "分组全部设备总量 ↑ · 本机项目 ↓" : "All grouped devices total ↑ · Local projects ↓"}{projects?.status === "partial" ? (zh ? " · Token 补扫中" : " · Token scan partial") : ""}</p>}
        {view === "tasks" && <p className="usage-note">
          {zh ? `${dateRange ? rangeLabel(dateRange) : periodLabel(period, true)} · 跨设备任务 ${rows.length} 项` : `${dateRange ? rangeLabel(dateRange) : periodLabel(period, false)} · ${rows.length} synced tasks`}
          {projects?.warnings.includes("scan_limit") ? (zh ? " · 正在补全历史…" : " · Loading history…") : projects?.status === "partial" ? (zh ? " · 部分记录" : " · Partial") : ""}
        </p>}
        {view === "tasks" && taskReconciliation && (taskReconciliation.mismatch
          ? <p className="usage-note" role="status">{taskReconciliation.mismatch === "tasks-exceed-local"
            ? (zh ? "可归属任务账超过本机设备账，可能来自扫描时点或来源差异；不显示负数差额。" : "Attributed tasks exceed the local device ledger, possibly due to scan timing or source differences; no negative remainder is shown.")
            : (zh ? "本机设备账超过当前分组总账，可能来自同步覆盖或时点差异；不显示负数差额。" : "The local device ledger exceeds the current group total, possibly due to sync coverage or timing; no negative remainder is shown.")}</p>
          : <p className="usage-note">{zh
            ? `本机未归属 ${scopeValue(taskReconciliation.outstandingLocal)} · 其他设备 ${scopeValue(taskReconciliation.nonLocal)}`
            : `Unattributed local ${scopeValue(taskReconciliation.outstandingLocal)} · Other devices ${scopeValue(taskReconciliation.nonLocal)}`}</p>)}
          <p>{global ? (zh ? "全局按现有用户分组汇总，每台设备只计一次；未分组设备单列。" : "Global combines configured user groups, counting each device once; unassigned devices are separate.") : (localUsage.length ? (zh ? "合并所选分组的 Codex 用量与已开启来源的本机用量。" : "Codex usage from this group plus local usage from enabled sources.") : (zh ? "仅计所选分组的 Codex 用量。" : "Only Codex usage from this group."))}{zh ? "Token 包含输入、缓存输入和输出，推理不重复累加。" : "Tokens include uncached input, cache and output; reasoning is not added twice."}</p>
          <p>{zh ? "金额优先使用自己的或共享空间的价格表，没有配置时使用 App 自带的参考价格；也会保留兼容的历史估算。它不是订阅实际扣费，也不是官方剩余额度。" : "Costs prefer your own or shared-space catalog, falling back to built-in reference prices and compatible historical estimates. They are not subscription charges or remaining quota."}</p>
          <p>{zh ? "日账与时段汇总不重复累加。仅在时间边界匹配时使用汇总；本周不等于近7天。离线设备保留截至快照时的统计。" : "Daily ledgers and range totals are never added twice. Ranges require matching date bounds; this week is not rolling seven days. Offline totals stop at their snapshot time."}</p>
          {view === "models" && <p>{zh ? "颜色按GPT数字代际从新到旧等间隔取红到蓝；同代按名称固定排序。隐藏或代际不明的模型为灰色；展开更多时重新均分色带。仅有名称的旧快照按原名称汇总，不猜测具体变体。" : "Visible GPT generations are spaced evenly from new/red to old/blue, with name-based ties. Hidden or unversioned models are gray; expanding resamples the palette. Name-only legacy rows stay name-grouped without guessing variants."}</p>}
          {view === "tasks" && <p>{zh ? "任务标题、每日用量及子 Agent 归属通过 Cloudflare 同步；不上传消息正文或项目路径。任务按设备与任务 ID 区分，只在同一设备内合并已证实的子 Agent。其他设备需升级并上传后才有任务明细；离线时保留上次快照。" : "Task titles, daily usage and subagent relationships sync via Cloudflare, without messages or project paths. Identity combines device and task IDs; subagents fold only within one device. Peers need to upgrade and upload task details; offline snapshots remain available."}</p>}
          {view === "tasks" && projects?.peerTasks?.some(peer => peer.partial) && <p>{zh ? "部分设备任务快照不完整，当前只计已接收明细。" : "Some peer task snapshots are partial; only received details are counted."}</p>}
          {view === "projects" && <p>{zh ? "项目按本机工作目录归属，Git worktree 合并至主仓库。成本使用本地价格表；价格或上下文无法确认时不估算。" : "Projects follow local working directories; Git worktrees share their main repository. Costs use a local catalog and remain unavailable when rates or context are unknown."}</p>}
          {(view === "tasks" || view === "projects") && projects && <p>{zh ? `已扫描 ${projects.scannedFiles} 份本机记录；缺失、超长或计数重置的记录可能无法完整归属。` : `${projects.scannedFiles} local files scanned; missing, oversized or reset-counter records may not be fully attributed.`}{projects.pricingUpdatedAt ? ` ${zh ? "价格表时间" : "Catalog date"}: ${projects.pricingUpdatedAt}` : ""}</p>}
          {summary?.missingDeviceIds.length ? <p>{zh ? `有 ${summary.missingDeviceIds.length} 台设备尚无可读快照。` : `${summary.missingDeviceIds.length} devices have no readable snapshot.`}</p> : null}
          {summary?.incompleteModels && <p>{zh ? "部分 Token 未能归属到模型，排行可能小于总量。" : "Some tokens have no model attribution; ranked totals may be smaller."}</p>}
          <ul>{summary?.devices.map((device) => <li key={device.id}>{device.id} · {device.updatedAt ? new Date(device.updatedAt).toLocaleString(zh ? "zh-CN" : "en-US") : (zh ? "时间未知" : "Unknown time")}</li>)}</ul>
        </div></details>
    </footer>
  </section>;
}
