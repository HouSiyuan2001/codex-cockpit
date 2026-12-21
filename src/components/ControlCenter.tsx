import { ArrowClockwise, ArrowSquareOut, GearSix, Monitor, Moon, Sun, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useState, type ReactNode, type PointerEvent as ReactPointerEvent } from "react";
import { personalFeedbackView } from "../lib/personComfort";
import { UI_FONT_OPTIONS, normalizeFontFamily } from "../lib/fonts";
import { personalizeComfortCurve } from "../lib/comfortFeedback";
import { useModalDialog } from "../lib/modalDialog";
import { claudeStatusLineConfig, setControlCenterCalendarOpen } from "../lib/bridge";
import type { DailyRecommendation } from "../lib/dynamicQuota";
import type { CodexDailyUsage, ComfortCode, ComfortFeedbackRecord, DailyUsageSummary, Language, WidgetPreferences } from "../types";
import { PersonComfortSection } from "./PersonComfortSection";
import type { TokeiUsage } from "../lib/tokeiUsage";
import { RangeSlider } from "./RangeSlider";
import { ResetRiskQuotaHeatmap } from "./ResetRiskQuotaHeatmap";
import { CodexUsagePanel } from "./CodexUsagePanel";
import { ClaudeUsagePanel } from "./ClaudeUsagePanel";
import { useSharedProviderUsage } from "../hooks/useSharedProviderUsage";
import { useLocalProviderUsage } from "../hooks/useClaudeUsage";
import { ProviderMark } from "./ProviderMark";
import { TeamMemberSettings } from "./TeamMemberSettings";
import { CloudSyncSettings } from "./CloudSyncSettings";
import { LocalUsageSourceSettings } from "./LocalUsageSourceSettings";
import { ClaudeNetworkGuide } from "./ClaudeNetworkGuide";
import { effectiveCockpitMode, enabledProviderFlags } from "../lib/geminiCockpit";

import { loadUsageTimeSelection, saveUsageTimeSelection, type UsageTimeSelection } from "../lib/usageTimeSelection";

export type ControlCenterPage = "quota" | "usage" | "settings";

interface Props {
  page?: ControlCenterPage;
  onPageChange?: (page: ControlCenterPage) => void;
  preferences: WidgetPreferences;
  language: Language;
  comfortFeedback?: readonly ComfortFeedbackRecord[];
  dailyUsage?: readonly DailyUsageSummary[];
  dailyUsageHistory?: readonly CodexDailyUsage[];
  dailyRecommendation?: DailyRecommendation | null;
  weeklyRemainingPercent?: number | null;
  carryInPercent?: number;
  onComfortFeedback?: (localDate: string, comfort: ComfortCode) => void;
  comfortUsage?: TokeiUsage | null;
  comfortPersonId?: string | null;
  comfortUsageError?: boolean;
  comfortSaving?: boolean;
  comfortSaveError?: string | null;
  onComfortPersonChange?: (personId: string | null) => void;
  onComfortSnapshotRefresh?: (localDate: string) => void;
  onUsageGroupsChange?: () => Promise<unknown> | void;
  onCheckUpdate?: () => void;
  updateContent?: ReactNode;
  updateBusy?: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onOpenCodexResets?: () => void;
  onDrag?: () => void;
  onPreferences: (value: WidgetPreferences) => void;
  onSliderInteraction?: (active: boolean) => void;
  autostartEnabled: boolean;
  onAutostart: (enabled: boolean) => void;
}

export function ControlCenter({ page: controlledPage, onPageChange, preferences, language, comfortFeedback = [], dailyUsage = [], dailyUsageHistory = [], dailyRecommendation = null, weeklyRemainingPercent = null, carryInPercent = 0, onComfortFeedback = () => undefined, comfortUsage = null, comfortPersonId = null, comfortUsageError = false, comfortSaving = false, comfortSaveError = null, onComfortPersonChange = () => undefined, onComfortSnapshotRefresh = () => undefined, onUsageGroupsChange = () => undefined, onCheckUpdate = () => undefined, updateContent, updateBusy = false, onClose, onRefresh, onOpenCodexResets = () => undefined, onDrag = () => undefined, onPreferences, onSliderInteraction = () => undefined, autostartEnabled, onAutostart }: Props) {
  const [lineConfig, setLineConfig] = useState<string | null>(null);
  const [claudeNetworkGuideOpen, setClaudeNetworkGuideOpen] = useState(false);
  const dialogRef = useModalDialog<HTMLElement>(onClose);
  const selectedPersonCurve = useMemo(() => personalizeComfortCurve(
    comfortFeedback.filter(record => (record.personId ?? null) === comfortPersonId)
      .map(record => personalFeedbackView(record, comfortUsage, dailyUsageHistory, dailyUsage)),
  ), [comfortFeedback, comfortPersonId, comfortUsage, dailyUsageHistory, dailyUsage]);
  const [localPage, setLocalPage] = useState<ControlCenterPage>("usage");
  const page = controlledPage ?? localPage;
  const [usageTimeSelection, setUsageTimeSelection] = useState(loadUsageTimeSelection);
  const changeUsageTimeSelection = (selection: UsageTimeSelection) => {
    setUsageTimeSelection(selection);
    saveUsageTimeSelection(selection);
  };
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [calendarPortalTarget, setCalendarPortalTarget] = useState<HTMLElement | null>(null);
  const zh = language !== "en";
  const selectedPersonName = comfortUsage?.groups.find(group => group.id === comfortPersonId)?.name
    ?? comfortFeedback.find(record => (record.personId ?? null) === comfortPersonId)?.personName
    ?? comfortPersonId
    ?? (zh ? "未归属旧记录" : "Unassigned legacy");
  const labels = zh ? {
    title: "控制中心",
    status: "双圆环仪表盘",
    refresh: "刷新额度",
    codexResets: "打开 Codex Resets",
    settings: "设置",
    display: "显示",
    font: "字体",
    localFontHint: "需在本机安装；未安装时自动使用系统字体。本应用不打包商业字体。",
    fontSize: "字大小",
    fontFamily: "界面字体",
    language: "语言",
    appearance: "主题",
    backgroundBlur: "背景模糊",
    capsuleLiquidGlass: "液态玻璃",
    pets: "宠物",
    backgroundBlurHint: "关闭后使用清晰透明背景",
    system: "跟随系统",
    light: "浅色",
    dark: "深色",
    behavior: "行为",
    notifications: "额度提醒",
    notificationsHint: "重置与恢复时提示",
    comfortReminder: "每日舒适度提醒",
    comfortReminderHint: "在 Codex 驾驶舱弹出「今天感觉？」",
    autostart: "开机启动",
    autostartHint: "登录系统后自动打开",
    source: "额度来自官方本地快照",
    done: "完成",
  } : {
    title: "Control center",
    status: "Dual-ring dashboard",
    refresh: "Refresh quota",
    codexResets: "Open Codex Resets",
    settings: "Settings",
    display: "Display",
    font: "Font",
    localFontHint: "Requires a local installation and falls back to the system font. Commercial font files are not bundled.",
    fontSize: "Text size",
    fontFamily: "UI font",
    language: "Language",
    appearance: "Theme",
    backgroundBlur: "Background blur",
    capsuleLiquidGlass: "Liquid Glass",
    pets: "Pets",
    backgroundBlurHint: "Use a clear transparent background when off",
    system: "System",
    light: "Light",
    dark: "Dark",
    behavior: "Behavior",
    notifications: "Quota alerts",
    notificationsHint: "Notify on reset and recovery",
    comfortReminder: "Daily comfort reminder",
    comfortReminderHint: "Show the ‘How did today feel?’ check-in for Codex",
    autostart: "Launch at login",
    autostartHint: "Open automatically after sign-in",
    source: "Quota comes from the official local snapshot",
    done: "Done",
  };
  const providerFlags = enabledProviderFlags(preferences);
  const cockpitMode = effectiveCockpitMode(preferences);
  const usageSources = (["codex", "claude", "gemini", "ai"] as const).filter(source =>
    source === "ai" ? providerFlags.codex && (providerFlags.claude || providerFlags.gemini) : providerFlags[source]);
  const initialUsageMode = usageSources.find(source => source === cockpitMode) ?? usageSources[0] ?? "codex";
  const [selectedUsageSource, setSelectedUsageSource] = useState(initialUsageMode);
  const usageSource = usageSources.includes(selectedUsageSource) ? selectedUsageSource : initialUsageMode;
  const colorMode = page === "usage" ? usageSource : "codex";
  const combinedUsage = page === "usage" && usageSource === "ai";
  const sharedProviderUsage = useSharedProviderUsage(page === "usage" && (providerFlags.claude || providerFlags.gemini));
  const claudeUsage = useLocalProviderUsage(combinedUsage && providerFlags.claude, 400);
  const geminiUsage = useLocalProviderUsage(combinedUsage && providerFlags.gemini, 400, "gemini");
  const updatePreferences = (patch: Partial<WidgetPreferences>) => onPreferences({ ...preferences, ...patch });
  const fontNeedsLocalInstallation = UI_FONT_OPTIONS.find(option => option.id === preferences.fontFamily)?.localOnly === true;
  const productName = `Codex ${zh ? "驾驶舱" : "Cockpit"}`;
  const changeCalendarOpen = (open: boolean) => {
    setCalendarOpen(open);
    void setControlCenterCalendarOpen(open).catch(() => undefined);
  };
  useEffect(() => {
    if (page === "usage" || !calendarOpen) return;
    setCalendarOpen(false);
    void setControlCenterCalendarOpen(false).catch(() => undefined);
  }, [page, calendarOpen]);
  const changePage = onPageChange ?? setLocalPage;
  const changeUsageSource = (source: typeof usageSource) => {
    if (source === usageSource) return;
    if (calendarOpen) changeCalendarOpen(false);
    setSelectedUsageSource(source);
  };

  const handleHeaderPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.button !== 0 || (event.target as Element).closest("button, input, select, textarea, a, summary, label, [role='radio'], [role='checkbox'], [role='slider']")) return;
    event.preventDefault();
    onDrag();
  };

  const handleInputPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target;
    if (document.documentElement.dataset.platform !== "linux") return;
    if (event.button > 0 || !(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || target.disabled) return;
    if (target instanceof HTMLInputElement && !["text", "url", "password", "search", "email", "tel", "number"].includes(target.type)) return;
    // GTK WebKit reveals inputs by scrolling their ancestors on mouse focus.
    // Focus before its default mousedown path so the visible field and its
    // hit region stay aligned. Default caret/selection handling remains intact.
    target.focus({ preventScroll: true });
  };

  return (
    <section
      ref={dialogRef}
      className={`control-center control-center--minimal${page === "usage" && calendarOpen ? " control-center--calendar-open" : ""}`}
      data-cockpit-mode={colorMode}
      role="dialog"
      aria-modal="true"
      aria-labelledby="control-center-title"
      tabIndex={-1}
      onPointerDownCapture={handleInputPointerDown}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <header
        className="control-header control-header--draggable"
        onPointerDown={handleHeaderPointerDown}
      >
        <div><h2 id="control-center-title">{labels.title}</h2></div>
        <button type="button" onClick={onClose} aria-label={zh ? "关闭" : "Close"} data-dialog-initial-focus><X /></button>
      </header>

      <nav className="usage-page-tabs" aria-label={zh ? "控制中心页面" : "Control center pages"}>
          <button type="button" aria-pressed={page === "usage"} onClick={() => changePage("usage")}>{zh ? "用量" : "Usage"}</button>
          <button type="button" aria-pressed={page === "quota"} onClick={() => changePage("quota")}>{zh ? "Codex 配速" : "Codex pacing"}</button>
          <button type="button" aria-pressed={page === "settings"} onClick={() => changePage("settings")}><GearSix aria-hidden="true" />{labels.settings}</button>
      </nav>
      <div className="control-body control-body--minimal">
        {page === "usage" && usageSources.length > 1 ? <div className="usage-source-switch" role="radiogroup" aria-label={zh ? "用量来源" : "Usage source"}>
          {usageSources.map((source) => {
            const selected = usageSource === source;
            const label = { codex: "Codex", claude: "Claude", gemini: "Gemini", ai: "AI" }[source];
            return <button key={source} type="button" role="radio" aria-label={label} aria-checked={selected} className={`usage-source-option usage-source-option--${source}${selected ? " is-active" : ""}`} onClick={() => changeUsageSource(source)}>{source === "ai" ? null : <ProviderMark provider={source} label={label} />}{label}</button>;
          })}
        </div> : null}
        {page === "usage" ? <>
          {usageSource === "gemini" || usageSource === "claude" ?
            <ClaudeUsagePanel key={usageSource} provider={usageSource} zh={zh} sharedUsage={sharedProviderUsage} memberUsage={comfortUsage} personColors={preferences.personRingColors} calendarOpen={calendarOpen} onCalendarOpenChange={changeCalendarOpen} calendarPortalTarget={calendarPortalTarget} timeSelection={[usageTimeSelection, changeUsageTimeSelection]} />
            : <CodexUsagePanel zh={zh} initialUsage={comfortUsage} onOpenSettings={() => changePage("settings")} calendarOpen={calendarOpen} onCalendarOpenChange={changeCalendarOpen} calendarPortalTarget={calendarPortalTarget} timeSelection={[usageTimeSelection, changeUsageTimeSelection]} combined={combinedUsage} sharedUsage={sharedProviderUsage} claudeEnabled={providerFlags.claude} geminiEnabled={providerFlags.gemini} claudeReport={combinedUsage && providerFlags.claude ? claudeUsage.report : null} geminiReport={combinedUsage && providerFlags.gemini ? geminiUsage.report : null} />}
        </> : page === "settings" ? <div className="control-settings-page" aria-label={labels.settings}>
        <section className="minimal-section" aria-labelledby="minimal-display-title">
          <header className="minimal-section-header"><strong id="minimal-display-title">{labels.display}</strong></header>
          <div className="minimal-font-field">
            <label htmlFor="minimal-font-family">{labels.font}</label>
            <select id="minimal-font-family" value={preferences.fontFamily} aria-describedby={fontNeedsLocalInstallation ? "minimal-font-hint" : undefined} onChange={(event) => updatePreferences({ fontFamily: normalizeFontFamily(event.target.value, preferences.fontFamily) })}>
              {UI_FONT_OPTIONS.map(option => <option key={option.id} value={option.id}>{zh ? option.zh : option.en}</option>)}
            </select>
            {fontNeedsLocalInstallation && <small id="minimal-font-hint">{labels.localFontHint}</small>}
          </div>
          <label className="minimal-slider-field">
            <span>{labels.fontSize}<output>{Math.round(preferences.fontScale * 100)}%</output></span>
            <RangeSlider min="1" max="2" step="0.05" value={preferences.fontScale} onChange={(event) => updatePreferences({ fontScale: Number(event.target.value) })} onInteractionChange={onSliderInteraction} aria-label={labels.fontSize} />
          </label>
        </section>

        <TeamMemberSettings usage={comfortUsage} loadingError={comfortUsageError} preferences={preferences} zh={zh} onPreferences={onPreferences} onSaved={onUsageGroupsChange} />
        <CloudSyncSettings usage={comfortUsage} zh={zh} onSynced={onUsageGroupsChange} />
        <LocalUsageSourceSettings zh={zh} onSaved={() => { void onUsageGroupsChange?.(); onRefresh(); }} />

        <section className="minimal-section" aria-labelledby="minimal-appearance-title">
          <header className="minimal-section-header"><strong id="minimal-appearance-title">{labels.appearance}</strong></header>
          <div className="minimal-appearance-options" role="radiogroup" aria-label={labels.appearance}>
            {([
              ["system", Monitor, labels.system],
              ["light", Sun, labels.light],
              ["dark", Moon, labels.dark],
            ] as const).map(([id, Icon, label]) => (
              <button key={id} type="button" role="radio" aria-checked={preferences.appearanceMode === id} className={preferences.appearanceMode === id ? "is-active" : ""} onClick={() => updatePreferences({ appearanceMode: id })}>
                <Icon /><span>{label}</span>
              </button>
            ))}
          </div>
          <div className="minimal-toggle-list minimal-toggle-list--appearance">
            <label className="minimal-toggle-row">
              <strong>{labels.pets}</strong>
              <span className="switch"><input type="checkbox" aria-label={labels.pets} checked={preferences.petsEnabled} onChange={(event) => updatePreferences({ petsEnabled: event.target.checked })} /><i /></span>
            </label>
            <label className="minimal-toggle-row">
              <span><strong>{labels.backgroundBlur}</strong><small>{labels.backgroundBlurHint}</small></span>
              <span className="switch"><input type="checkbox" aria-label={labels.backgroundBlur} checked={preferences.backgroundBlur} onChange={(event) => updatePreferences({ backgroundBlur: event.target.checked })} /><i /></span>
            </label>
            {/^Mac/i.test(navigator.platform) && (
              <label className="minimal-toggle-row">
                <strong>{labels.capsuleLiquidGlass}</strong>
                <span className="switch"><input type="checkbox" aria-label={labels.capsuleLiquidGlass} checked={preferences.capsuleLiquidGlass} onChange={(event) => updatePreferences({ capsuleLiquidGlass: event.target.checked })} /><i /></span>
              </label>
            )}
          </div>
        </section>

        <section className="minimal-section" aria-labelledby="minimal-language-title">
          <header className="minimal-section-header"><strong id="minimal-language-title">{labels.language}</strong></header>
          <div className="minimal-language-options" role="radiogroup" aria-label={labels.language}>
            {([
              ["zh-CN", "中文"],
              ["en", "English"],
            ] as const).map(([id, label]) => (
              <button key={id} type="button" role="radio" aria-checked={preferences.language === id} className={preferences.language === id ? "is-active" : ""} onClick={() => updatePreferences({ language: id })}>
                <span>{label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="minimal-section" aria-labelledby="minimal-behavior-title">
          <header className="minimal-section-header"><strong id="minimal-behavior-title">{labels.behavior}</strong></header>
          <div className="minimal-toggle-list">
            <label className="minimal-toggle-row">
              <span><strong>{labels.notifications}</strong><small>{labels.notificationsHint}</small></span>
              <span className="switch"><input type="checkbox" aria-label={labels.notifications} checked={preferences.notificationsEnabled} onChange={(event) => updatePreferences({ notificationsEnabled: event.target.checked })} /><i /></span>
            </label>
            <label className="minimal-toggle-row">
              <span><strong>{labels.comfortReminder}</strong><small>{labels.comfortReminderHint}</small></span>
              <span className="switch"><input type="checkbox" aria-label={labels.comfortReminder} checked={preferences.comfortReminderEnabled} onChange={(event) => updatePreferences({ comfortReminderEnabled: event.target.checked })} /><i /></span>
            </label>
            <label className="minimal-toggle-row">
              <span><strong>{zh ? "Codex 驾驶舱" : "Codex Cockpit"}</strong></span>
              <span className="switch"><input type="checkbox" aria-label={zh ? "Codex 驾驶舱" : "Codex Cockpit"} checked={providerFlags.codex} disabled={!providerFlags.claude && !providerFlags.gemini} onChange={(event) => {
                if (event.target.checked) {
                  updatePreferences({ codexEnabled: true });
                  return;
                }
                const bothOthers = providerFlags.claude && providerFlags.gemini;
                const nextMode = preferences.cockpitMode === "codex"
                  ? (bothOthers ? "ai" : providerFlags.claude ? "claude" : "gemini")
                  : (preferences.cockpitMode === "ai" && !bothOthers ? (providerFlags.claude ? "claude" : "gemini") : preferences.cockpitMode);
                updatePreferences({ codexEnabled: false, cockpitMode: nextMode });
              }} /><i /></span>
            </label>
            <label className="minimal-toggle-row">
              <span><strong>Claude</strong><small>{zh ? "显示 Claude 与 AI 驾驶舱及 Claude 用量" : "Show Claude and AI cockpits and Claude usage"}</small></span>
              <span className="switch"><input type="checkbox" aria-label="Claude" checked={preferences.claudeEnabled} disabled={!providerFlags.codex && !providerFlags.gemini} onChange={(event) => {
                if (event.target.checked) {
                  setClaudeNetworkGuideOpen(true);
                  updatePreferences({ claudeEnabled: true });
                  return;
                }
                const bothOthers = providerFlags.codex && providerFlags.gemini;
                const nextMode = preferences.cockpitMode === "claude"
                  ? (bothOthers ? "ai" : providerFlags.codex ? "codex" : "gemini")
                  : (preferences.cockpitMode === "ai" && !bothOthers ? (providerFlags.codex ? "codex" : "gemini") : preferences.cockpitMode);
                setClaudeNetworkGuideOpen(false);
                updatePreferences({ claudeEnabled: false, cockpitMode: nextMode });
              }} /><i /></span>
            </label>
            {preferences.claudeEnabled && (
              <ClaudeNetworkGuide zh={zh} open={claudeNetworkGuideOpen} onOpenChange={setClaudeNetworkGuideOpen} />
            )}
            {preferences.claudeEnabled && (
              <details onToggle={event => {
                if (event.currentTarget.open) void claudeStatusLineConfig().then(setLineConfig).catch(() => setLineConfig(null));
              }}>
                <summary>{zh ? "Claude Code 状态栏备用读取" : "Claude Code status line fallback"}</summary>
                <small>{zh
                  ? "将下方的 statusLine 字段合并到 ~/.claude/settings.json，再重启 Claude Code。已有状态栏请勿覆盖。仅在本机缓存额度，移除此字段即可停用。"
                  : "Merge the statusLine field into ~/.claude/settings.json and restart Claude Code. Keep any existing status line. Quota is cached locally. Remove this field to disable."}</small>
                {lineConfig && <textarea aria-label="Claude statusLine JSON" readOnly rows={3} style={{ width: "100%" }} value={lineConfig} onFocus={event => event.currentTarget.select()} />}
              </details>
            )}
            <label className="minimal-toggle-row">
              <span><strong>Gemini</strong></span>
              <span className="switch"><input type="checkbox" aria-label="Gemini" checked={Boolean(preferences.geminiEnabled)} disabled={!providerFlags.codex && !providerFlags.claude} onChange={(event) => {
                if (event.target.checked) {
                  updatePreferences({ geminiEnabled: true });
                  return;
                }
                const bothOthers = providerFlags.codex && providerFlags.claude;
                const nextMode = preferences.cockpitMode === "gemini"
                  ? (bothOthers ? "ai" : providerFlags.codex ? "codex" : "claude")
                  : (preferences.cockpitMode === "ai" && !bothOthers ? (providerFlags.codex ? "codex" : "claude") : preferences.cockpitMode);
                updatePreferences({ geminiEnabled: false, cockpitMode: nextMode });
              }} /><i /></span>
            </label>
            <label className="minimal-toggle-row">
              <span><strong>{zh ? "5h 到期补刷" : "5h refresh fallback"}</strong><small>{zh ? "Codex / Claude 可能消耗少量额度。Gemini 自动只读补刷。" : "Codex / Claude may use quota. Gemini refresh is read-only."}</small></span>
              <span className="switch"><input type="checkbox" checked={preferences.autoRefreshFiveHourQuota}
                onChange={(event) => updatePreferences({ autoRefreshFiveHourQuota: event.target.checked })} /><i /></span>
            </label>
            <label className="minimal-toggle-row">
              <span><strong>{labels.autostart}</strong><small>{labels.autostartHint}</small></span>
              <span className="switch"><input type="checkbox" aria-label={labels.autostart} checked={autostartEnabled} onChange={(event) => onAutostart(event.target.checked)} /><i /></span>
            </label>
          </div>
        </section>

        <section className="minimal-section">
          <header className="minimal-section-header"><strong>{zh ? "应用更新" : "App updates"}</strong><button type="button" disabled={updateBusy} onClick={onCheckUpdate}>{zh ? "检查更新" : "Check for updates"}</button></header>
          {updateContent}
          <label className="minimal-toggle-row"><span>{zh ? "版本通道" : "Release channel"}</span><select aria-label={zh ? "版本通道" : "Release channel"} value={preferences.updateChannel} onChange={event => updatePreferences({ updateChannel: event.target.value === "beta" ? "beta" : "stable", skippedUpdateVersion: null })}><option value="stable">{zh ? "正式版" : "Stable"}</option><option value="beta">{zh ? "测试版" : "Beta"}</option></select></label>
          <label className="minimal-toggle-row">
            <span><strong>{zh ? "自动下载更新" : "Download updates automatically"}</strong><small>{zh ? "后台检查并下载，准备好后提醒你重启安装。" : "Checks in the background and asks you to restart when ready."}</small></span>
            <span className="switch"><input type="checkbox" aria-label={zh ? "自动下载更新" : "Download updates automatically"} checked={preferences.automaticUpdates} onChange={event => updatePreferences({ automaticUpdates: event.target.checked })} /><i /></span>
          </label>
        </section>
        <footer className="minimal-footer"><span>{labels.source}</span><button type="button" onClick={onClose}>{labels.done}</button></footer>
        </div> : <>
        <section className="minimal-status-card" aria-label={labels.status}>
          <div className="minimal-status-mark" aria-hidden="true"><span /></div>
          <div><strong>{productName}</strong></div>
          <div className="minimal-status-actions">
            <button type="button" className="minimal-external-link" onClick={onOpenCodexResets} aria-label={labels.codexResets} title={labels.codexResets}><ArrowSquareOut weight="bold" /></button>
            <button type="button" className="minimal-refresh" onClick={onRefresh}><ArrowClockwise /><span>{labels.refresh}</span></button>
          </div>
        </section>

        <ResetRiskQuotaHeatmap
          language={language}
          comfortPersonName={selectedPersonName}
          comfortCurve={selectedPersonCurve}
          currentRemainingPercent={dailyRecommendation?.dayPlan?.remainingPercent ?? weeklyRemainingPercent}
          currentRiskPercent={dailyRecommendation?.resetRiskPercent ?? null}
          daysLeftInCycle={dailyRecommendation?.futureDays ?? null}
          todayUsedPercent={dailyRecommendation?.dayPlan ? 0 : dailyRecommendation?.todayUsedPercent ?? 0}
          dayPlan={dailyRecommendation?.dayPlan}
          todayFractionRemaining={dailyRecommendation?.todayFractionRemaining ?? 1}
          isWeekend={(dailyRecommendation?.weekday ?? 0) >= 5}
        />

        <PersonComfortSection curve={selectedPersonCurve} data={comfortUsage} personId={comfortPersonId} records={comfortFeedback} dailyUsage={dailyUsage} dailyUsageHistory={dailyUsageHistory} language={language} loadingError={comfortUsageError} saving={comfortSaving} error={comfortSaveError} onPersonChange={onComfortPersonChange} onChange={onComfortFeedback} onRefreshSnapshot={onComfortSnapshotRefresh} />

        <footer className="minimal-footer"><span>{labels.source}</span><button type="button" onClick={onClose}>{labels.done}</button></footer>
        </>}
      </div>
      <aside className="usage-calendar control-calendar-side" ref={setCalendarPortalTarget} aria-label={zh ? "日历侧栏" : "Calendar side panel"} />
    </section>
  );
}
