// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_WIDGET_PREFERENCES } from "../lib/preferences";
import type { WidgetPreferences } from "../types";
import { ControlCenter } from "./ControlCenter";
import { buildMidnightQuotaPlan } from "../lib/midnightQuotaPlan";
import { COMFORT_CURVE_VERSION } from "../lib/comfortFeedback";
import type { ComfortFeedbackRecord } from "../types";
import { UI_FONT_OPTIONS } from "../lib/fonts";

it.each(["en", "zh-CN"] as const)("offers the requested fonts, with clear local-font fallback guidance in %s", (language) => {
  const onPreferences = vi.fn();
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, language, fontFamily: "smiley" as const, fontScale: 1.75 };
  const props = { preferences, language, onClose: vi.fn(), onRefresh: vi.fn(), onPreferences, autostartEnabled: false, onAutostart: vi.fn() };
  const view = render(<ControlCenter {...props} />);
  fireEvent.click(screen.getByRole("button", { name: language === "en" ? "Settings" : "设置" }));
  const fontSelect = screen.getByRole("combobox", { name: language === "en" ? "Font" : "字体" });
  expect(fontSelect).toHaveValue("smiley");
  expect(fontSelect).not.toHaveAttribute("aria-describedby");
  expect(screen.getByRole("slider", { name: language === "en" ? "Text size" : "字大小" })).toHaveAttribute("value", "1.75");
  expect(screen.queryByLabelText(language === "en" ? "Font preview" : "字体预览")).not.toBeInTheDocument();
  expect(screen.queryByText(language === "en" ? "Codex Cockpit · Used today 12.5%" : "Codex 驾驶舱 · 今日已用 12.5%")).not.toBeInTheDocument();
  expect(screen.queryByText(language === "en" ? "Applies immediately without changing the text size." : "切换后立即生效，字号保持不变。")).not.toBeInTheDocument();
  expect(view.container.querySelector(".minimal-font-preview")).toBeNull();
  expect(Array.from(fontSelect.querySelectorAll("option")).map(option => option.value)).toEqual(UI_FONT_OPTIONS.map(option => option.id));
  for (const { id } of UI_FONT_OPTIONS) {
    fireEvent.change(fontSelect, { target: { value: id } });
    expect(onPreferences).toHaveBeenLastCalledWith(expect.objectContaining({ fontFamily: id, fontScale: 1.75 }));
  }
  for (const fontFamily of ["yahei", "times", "fz-song"] as const) {
    view.rerender(<ControlCenter {...props} preferences={{ ...preferences, fontFamily }} />);
    expect(screen.getByRole("combobox", { name: language === "en" ? "Font" : "字体" })).toHaveValue(fontFamily);
    expect(screen.getByRole("combobox", { name: language === "en" ? "Font" : "字体" })).toHaveAccessibleDescription(language === "en"
      ? "Requires a local installation and falls back to the system font. Commercial font files are not bundled."
      : "需在本机安装；未安装时自动使用系统字体。本应用不打包商业字体。");
  }
});

it("puts Usage first in the control center navigation", () => {
  render(<ControlCenter preferences={DEFAULT_WIDGET_PREFERENCES} language="zh-CN" onClose={() => {}} onRefresh={() => {}} onPreferences={() => {}} autostartEnabled={false} onAutostart={() => {}} />);
  const nav = screen.getByRole("navigation", { name: "控制中心页面" });
  expect(Array.from(nav.querySelectorAll("button")).map(button => button.textContent)).toEqual(["用量", "Codex 配速", "设置"]);
  expect(screen.getByRole("button", { name: "用量" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Codex 配速" })).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(screen.getByRole("button", { name: "Codex 配速" }));
  expect(screen.getByRole("button", { name: "Codex 配速" })).toHaveAttribute("aria-pressed", "true");
  cleanup();
  render(<ControlCenter preferences={DEFAULT_WIDGET_PREFERENCES} language="zh-CN" onClose={() => {}} onRefresh={() => {}} onPreferences={() => {}} autostartEnabled={false} onAutostart={() => {}} />);
  expect(screen.getByRole("button", { name: "用量" })).toHaveAttribute("aria-pressed", "true");
});

it("uses the Codex palette for pacing and settings while retaining the selected usage provider", () => {
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, cockpitMode: "claude" as const, claudeEnabled: true };
  const props = { language: "en" as const, onClose: vi.fn(), onRefresh: vi.fn(), onPreferences: vi.fn(), autostartEnabled: false, onAutostart: vi.fn() };
  const { rerender } = render(<ControlCenter {...props} preferences={preferences} />);
  const dialog = screen.getByRole("dialog");

  expect(dialog).toHaveAttribute("data-cockpit-mode", "claude");
  fireEvent.click(screen.getByRole("radio", { name: /Codex/ }));
  expect(dialog).toHaveAttribute("data-cockpit-mode", "codex");
  fireEvent.click(screen.getByRole("radio", { name: "AI" }));
  expect(dialog).toHaveAttribute("data-cockpit-mode", "ai");
  fireEvent.click(screen.getByRole("button", { name: "Codex pacing" }));
  expect(dialog).toHaveAttribute("data-cockpit-mode", "codex");
  expect(screen.queryByRole("radiogroup", { name: "Quota source" })).not.toBeInTheDocument();
  expect(screen.queryByRole("radio", { name: "Claude" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open Codex Resets" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Refresh quota" }));
  expect(props.onRefresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  expect(dialog).toHaveAttribute("data-cockpit-mode", "codex");
  fireEvent.click(screen.getByRole("button", { name: "Usage" }));
  expect(dialog).toHaveAttribute("data-cockpit-mode", "ai");
  expect(props.onPreferences).not.toHaveBeenCalled();

  rerender(<ControlCenter {...props} preferences={{ ...preferences, cockpitMode: "codex", claudeEnabled: false }} />);
  expect(dialog).toHaveAttribute("data-cockpit-mode", "codex");
  expect(screen.queryByRole("radiogroup", { name: "Usage source" })).not.toBeInTheDocument();
});

it("offers AI usage for Codex and Gemini with Claude disabled", async () => {
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, cockpitMode: "ai" as const, geminiEnabled: true };
  render(<ControlCenter preferences={preferences} language="en" onClose={vi.fn()} onRefresh={vi.fn()} onPreferences={vi.fn()} autostartEnabled={false} onAutostart={vi.fn()} />);
  const sources = screen.getByRole("radiogroup", { name: "Usage source" });
  expect(within(sources).getAllByRole("radio").map(button => button.textContent)).toEqual(["Codex", "Gemini", "AI"]);
  expect(within(sources).getByRole("radio", { name: "AI" })).toHaveAttribute("aria-checked", "true");
  const aiUsage = await screen.findByRole("region", { name: "AI usage" });
  fireEvent.change(within(aiUsage).getByRole("combobox", { name: "Usage group" }), { target: { value: "global" } });
  fireEvent.change(within(aiUsage).getByRole("combobox", { name: "Usage view" }), { target: { value: "models" } });
  expect(await within(aiUsage).findByText("Gemini")).toBeVisible();
  expect(within(aiUsage).queryByText("Opus 5.5")).toBeNull();
  fireEvent.click(within(aiUsage).getByRole("button", { name: "Calendar" }));
  const calendar = screen.getByRole("region", { name: "Usage calendar" });
  expect(calendar).toHaveAttribute("data-calendar-palette", "ai");
  expect(calendar.querySelector(".usage-calendar-legend i")).toHaveStyle({
    background: "linear-gradient(90deg, rgb(48, 91, 132) 0%, rgb(150, 207, 211) 50%, rgb(255, 224, 164) 68%, rgb(250, 159, 72) 84%, rgb(230, 88, 81) 100%)",
  });
  expect(calendar.querySelector('.usage-calendar-cell[style*="background-color: rgb(230, 88, 81)"]')).toBeInTheDocument();
  fireEvent.click(within(sources).getByRole("radio", { name: "Gemini" }));
  expect(await screen.findByRole("region", { name: "Gemini usage" })).toBeInTheDocument();
});

it("shares the last usage period across providers and restores it when reopened", async () => {
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, claudeEnabled: true, geminiEnabled: true };
  const props = { preferences, language: "en" as const, onClose: vi.fn(), onRefresh: vi.fn(), onPreferences: vi.fn(), autostartEnabled: false, onAutostart: vi.fn() };
  const view = render(<ControlCenter {...props} />);
  const period = () => screen.findByRole("combobox", { name: "Usage period" });
  expect(await period()).toHaveValue("today");
  fireEvent.change(await period(), { target: { value: "7d" } });
  for (const provider of ["Claude", "Gemini", "AI", "Codex"]) {
    fireEvent.click(screen.getByRole("radio", { name: provider }));
    expect(await period()).toHaveValue("7d");
  }
  view.unmount();
  render(<ControlCenter {...props} />);
  expect(await period()).toHaveValue("7d");
});

it("filters Claude usage through the calendar and shares the cost metric with the trend", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-11T04:00:00Z"));
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, claudeEnabled: true, cockpitMode: "claude" as const };
  render(<ControlCenter preferences={preferences} language="zh-CN" onClose={vi.fn()} onRefresh={vi.fn()} onPreferences={vi.fn()} autostartEnabled={false} onAutostart={vi.fn()} />);
  expect(await screen.findByRole("region", { name: "每日 Token" })).toBeInTheDocument();
  expect(screen.getByText("估算成本 $10.00")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "日历" }));
  const sidebar = screen.getByRole("complementary", { name: "日历侧栏" });
  const calendar = within(sidebar).getByRole("region", { name: "用量日历" });
  expect(calendar).toHaveAttribute("data-calendar-palette", "claude");
  fireEvent.click(within(calendar).getByRole("button", { name: "成本" }));
  const day = within(calendar).getByRole("button", { name: "2026-11-09 · $30.30" });
  expect(day).toHaveStyle({ backgroundColor: "rgb(161, 70, 31)" });
  fireEvent.click(day);
  expect(screen.getByRole("button", { name: "日历" }).querySelector(".usage-calendar-trigger-tile")).toHaveStyle({ backgroundColor: "rgb(161, 70, 31)" });
  expect(screen.getByRole("combobox", { name: "统计时间" })).toHaveDisplayValue("2026-11-09");
  expect(screen.getByRole("region", { name: "Claude 用量" })).toHaveTextContent("$30.30");
  const trend = screen.getByRole("region", { name: "每日估算金额" });
  expect(within(trend).getByTitle("2026-11-03 – 2026-11-09")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("radio", { name: /Codex/ }));
  expect(screen.queryByRole("region", { name: "用量日历" })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog")).not.toHaveClass("control-center--calendar-open");
  expect(await screen.findByRole("combobox", { name: "统计时间" })).toHaveDisplayValue("2026-11-09");
});

it("changes the UI font from Display while preserving the other preferences", () => {
  const onPreferences = vi.fn();
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, fontScale: 1.3, automaticUpdates: false };
  const props = { language: "zh-CN" as const, onClose: () => {}, onRefresh: () => {}, onPreferences, autostartEnabled: false, onAutostart: () => {} };
  const { rerender } = render(<ControlCenter {...props} preferences={preferences} />);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  const font = screen.getByRole("combobox", { name: "字体" });
  expect(font).toHaveValue(preferences.fontFamily);
  fireEvent.change(font, { target: { value: "yahei" } });
  expect(onPreferences).toHaveBeenLastCalledWith({ ...preferences, fontFamily: "yahei" });
  rerender(<ControlCenter {...props} preferences={onPreferences.mock.lastCall![0]} />);
  expect(screen.getByRole("combobox", { name: "字体" })).toHaveValue("yahei");
});

it("edits and resets a person's ring color through preferences", () => {
  const onPreferences = vi.fn();
  render(<ControlCenter preferences={{ ...DEFAULT_WIDGET_PREFERENCES, personRingColors: { alex: "#123456" } }} language="zh-CN" onClose={() => {}} onRefresh={() => {}} onPreferences={onPreferences} autostartEnabled={false} onAutostart={() => {}} comfortUsage={{ fetchedAt: new Date().toISOString(), status: "ready", warnings: [], projectBreakdownAvailable: false, defaultGroupId: "alex", groups: [{ id: "alex", name: "成员甲", deviceIds: [] }], devices: [] }} />);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  const input = screen.getByLabelText("成员甲 圆环颜色");
  expect(input).toHaveValue("#123456");
  fireEvent.change(input, { target: { value: "#abcdef" } });
  expect(onPreferences).toHaveBeenLastCalledWith(expect.objectContaining({ personRingColors: { alex: "#abcdef" } }));
  fireEvent.click(screen.getByLabelText("成员甲 恢复默认颜色"));
  expect(onPreferences).toHaveBeenLastCalledWith(expect.objectContaining({ personRingColors: {} }));
});

it("edits members and device ownership from the settings page", async () => {
  const usage = { fetchedAt: new Date().toISOString(), status: "ready" as const, warnings: [], projectBreakdownAvailable: false, defaultGroupId: "alex", groups: [{ id: "alex", name: "成员甲", deviceIds: ["Mac mini"] }], devices: [{ id: "Mac mini", updatedAt: new Date().toISOString(), stale: false, daily: {}, ranges: {} }] };
  render(<ControlCenter preferences={DEFAULT_WIDGET_PREFERENCES} language="zh-CN" onClose={() => {}} onRefresh={() => {}} onPreferences={() => {}} autostartEnabled={false} onAutostart={() => {}} comfortUsage={usage} />);
  fireEvent.click(screen.getByRole("button", { name: "设置" }));
  expect(screen.getByRole("region", { name: "组员与设备" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "设备归属: Mac mini" })).toHaveValue("alex");
  fireEvent.change(screen.getByRole("textbox", { name: "组员名称 1" }), { target: { value: "成员甲的新名称" } });
  fireEvent.click(screen.getByRole("button", { name: "保存组员" }));
  expect((await screen.findAllByText("成员甲的新名称")).length).toBeGreaterThan(0);
});

it("keeps the heatmap basis, marker, and curve on the selected person's fitted k", () => {
  const now = new Date("2026-09-22T00:00:00Z");
  const localDate = now.toISOString().slice(0, 10);
  const record = (personId: string, used: number): ComfortFeedbackRecord => ({
    personId, localDate, observedAt: now.toISOString(), comfort: "comfortable",
    observedUsedPercent: used, usageObservedAt: now.toISOString(), usageCoverage: "complete",
    usageSource: "official-snapshot", curveVersion: COMFORT_CURVE_VERSION,
    quotaAllocation: { metricVersion: "cost-share-v1", localDate, observedAt: now.toISOString(),
      totalUsedPercent: used, personCostUsd: 1, totalCostUsd: 1, costShare: 1,
      allocatedUsedPercent: used, coverage: "complete", deviceIds: ["test"], missingDeviceIds: [] },
  });
  const records = [record("person-a", 20), record("person-b", 70)];
  const recommendation = buildMidnightQuotaPlan({
    snapshot: { provider: "codex", displayName: "Codex", plan: "Pro", status: "ok", updatedAt: now.toISOString(), message: null, shortWindow: null, resetCredits: null, weeklyWindow: { windowSeconds: 604800, remainingPercent: 100, resetsAt: new Date(now.getTime() + 86400000).toISOString() } },
    history: [], riskPercent: 50, forecast: null, fatigueKneePercent: 25, now,
  })!;
  recommendation.policyVersion = "shared-account-plan-v1";
  const comfortUsage = { fetchedAt: now.toISOString(), status: "ready" as const, warnings: [], projectBreakdownAvailable: false, defaultGroupId: "person-a",
    groups: [{ id: "person-a", name: "Alice", deviceIds: [] }, { id: "person-b", name: "Bob", deviceIds: [] }, { id: "person-empty", name: "Charlie", deviceIds: [] }], devices: [] };
  const props = { preferences: DEFAULT_WIDGET_PREFERENCES, language: "en" as const,
    onClose: vi.fn(), onRefresh: vi.fn(), onPreferences: vi.fn(), autostartEnabled: false,
    onAutostart: vi.fn(), comfortUsage, comfortFeedback: records, dailyRecommendation: recommendation, weeklyRemainingPercent: 100 };
  const view = render(<ControlCenter {...props} comfortPersonId="person-a" />);
  fireEvent.click(screen.getByRole("button", { name: "Codex pacing" }));
  const legend = () => view.container.querySelector(".reset-risk-heatmap-legend")!.textContent;
  const badge = () => view.container.querySelector(".person-comfort-section header > span")!.textContent!.split(" = ")[1];
  const basis = () => view.container.querySelector(".reset-risk-heatmap > header > span")!.textContent;
  const label = () => view.container.querySelector(".reset-risk-heatmap-current-label")!.textContent;
  expect(legend()).toBe("0.0%" + badge());
  expect(basis()).toContain("Alice · Heatmap basis k " + badge());
  expect(basis()).toContain("low confidence");
  const first = legend(), originalLabel = label();
  view.rerender(<ControlCenter {...props} comfortPersonId="person-b" />);
  expect(legend()).toBe("0.0%" + badge());
  expect(basis()).toContain("Bob · Heatmap basis k " + badge());
  expect(legend()).not.toBe(first);
  expect(label()).not.toBe(originalLabel);
  const secondLabel = label();
  view.rerender(<ControlCenter {...props} comfortFeedback={[record("person-a", 20), record("person-b", 5)]} comfortPersonId="person-b" />);
  expect(legend()).toBe("0.0%" + badge());
  expect(basis()).toContain("Bob · Heatmap basis k " + badge());
  expect(label()).not.toBe(secondLabel);
  view.rerender(<ControlCenter {...props} comfortPersonId="person-empty" />);
  expect(legend()).toBe("0.0%25.0%");
  expect(badge()).toBe("25.0%");
  expect(basis()).toBe("Charlie · Default basis k 25.0% · no usable feedback");
});

it.each(["zh-CN", "en"] as const)("opens optional Claude networking guidance on enable and copies a generic prompt in %s", async (language) => {
  const zh = language === "zh-CN";
  const preferences = { ...DEFAULT_WIDGET_PREFERENCES, claudeEnabled: false };
  const onPreferences = vi.fn();
  const clipboard = { writeText: vi.fn().mockResolvedValue(undefined) };
  const previousClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
  try {
    const props = { preferences, page: "settings" as const, language, onClose: vi.fn(), onRefresh: vi.fn(), onPreferences, autostartEnabled: false, onAutostart: vi.fn() };
    const view = render(<ControlCenter {...props} />);
    const title = zh ? "Claude 网络配置" : "Claude network setup";
    expect(screen.queryByRole("button", { name: title })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Claude" }));
    expect(onPreferences).toHaveBeenCalledWith({ ...preferences, claudeEnabled: true });
    view.rerender(<ControlCenter {...props} preferences={{ ...preferences, claudeEnabled: true }} />);
    expect(screen.getByRole("button", { name: title })).toHaveAttribute("aria-expanded", "true");
    const copy = screen.getByRole("button", { name: zh ? "复制给 Agent" : "Copy for Agent" });
    fireEvent.click(copy);
    await waitFor(() => expect(clipboard.writeText).toHaveBeenCalledOnce());
    expect(clipboard.writeText.mock.calls[0][0]).toContain("claude-proxy.json");
    expect(clipboard.writeText.mock.calls[0][0]).toContain("127.0.0.1");
    expect(await screen.findByText(zh ? "已复制" : "Copied")).toBeInTheDocument();
    clipboard.writeText.mockRejectedValueOnce(new Error("denied"));
    fireEvent.click(copy);
    expect(await screen.findByRole("textbox", { name: zh ? "Agent 配置提示词" : "Agent setup prompt" })).toHaveValue(clipboard.writeText.mock.calls[0][0]);
    fireEvent.click(screen.getByRole("button", { name: title }));
    expect(screen.getByRole("button", { name: title })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: zh ? "复制给 Agent" : "Copy for Agent" })).not.toBeInTheDocument();
    view.unmount();
    render(<ControlCenter {...props} preferences={{ ...preferences, claudeEnabled: true }} />);
    expect(screen.getByRole("button", { name: title })).toHaveAttribute("aria-expanded", "false");
  } finally {
    if (previousClipboard) Object.defineProperty(navigator, "clipboard", previousClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

afterEach(() => { cleanup(); window.localStorage.clear(); delete document.documentElement.dataset.platform; vi.useRealTimers(); vi.restoreAllMocks(); });

function installPointerEvent(): void {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;

    constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  Object.defineProperty(window, "PointerEvent", { configurable: true, value: TestPointerEvent });
}

function renderControlCenter(onRefresh = vi.fn(), onPreferences = vi.fn(), onSliderInteraction = vi.fn(), preferences: WidgetPreferences = { ...DEFAULT_WIDGET_PREFERENCES, language: "en" }, onOpenCodexResets = vi.fn(), onDrag = vi.fn()) {
  render(
    <ControlCenter
      preferences={preferences}
      language={preferences.language}
      onClose={vi.fn()}
      onRefresh={onRefresh}
      onOpenCodexResets={onOpenCodexResets}
      onDrag={onDrag}
      onPreferences={onPreferences}
      onSliderInteraction={onSliderInteraction}
      autostartEnabled
      onAutostart={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /^Codex (pacing|配速)$/ }));
  return { onPreferences, onSliderInteraction };
}

describe("ControlCenter essentials", () => {
  it("shows the frozen day total even when live balance and observed usage change", () => {
    const at = "2026-09-11T05:00:00Z";
    const resetsAt = "2026-09-16T12:23:20Z";
    const recommendation = buildMidnightQuotaPlan({
      snapshot: { provider: "codex", displayName: "Codex", plan: "Pro", status: "ok", updatedAt: at, message: null, shortWindow: null, resetCredits: null, weeklyWindow: { windowSeconds: 604800, remainingPercent: 23, resetsAt } },
      history: [{ provider: "codex", capturedAt: "2026-09-10T16:00:00Z", metric: 43, metricKind: "percent", status: "ok", resetsAt }],
      riskPercent: 86, forecast: null, fatigueKneePercent: 25, now: new Date(at),
    })!;
    const props = { preferences: DEFAULT_WIDGET_PREFERENCES, language: "zh-CN" as const, onClose: vi.fn(), onRefresh: vi.fn(), onPreferences: vi.fn(), autostartEnabled: true, onAutostart: vi.fn() };
    const view = render(<ControlCenter {...props} dailyRecommendation={recommendation} weeklyRemainingPercent={23} />);
    fireEvent.click(screen.getByRole("button", { name: "Codex 配速" }));
    const label = `拟合建议 ${recommendation.targetPercent.toFixed(1)}%`;
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText("未归属旧记录 · 默认基准 k 25.0% · 无有效反馈")).toBeInTheDocument();
    view.rerender(<ControlCenter {...props} dailyRecommendation={{ ...recommendation, todayUsedPercent: 30 }} weeklyRemainingPercent={13} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
  it("keeps daily information separate from the settings page", () => {
    renderControlCenter();

    expect(screen.getByText("Codex Cockpit")).toBeInTheDocument();
    expect(screen.queryByText("Dual-ring dashboard")).not.toBeInTheDocument();
    expect(screen.queryByText(/LOCAL FIRST/)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Comfort curve" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Experience history" })).toBeInTheDocument();
    expect(screen.queryByText("Only the settings you use every day")).not.toBeInTheDocument();
    expect(screen.queryByText("Text size")).not.toBeInTheDocument();
    expect(screen.queryByText("Theme")).not.toBeInTheDocument();
    expect(screen.queryByText("Behavior")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByText("Text size")).toBeInTheDocument();
    expect(screen.getByText("Language")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "English" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("Theme")).toBeInTheDocument();
    expect(screen.getByText("Behavior")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Health" })).not.toBeInTheDocument();
    expect(screen.queryByText("History")).not.toBeInTheDocument();
    expect(screen.queryByText("Backup and migration")).not.toBeInTheDocument();
  });

  it("keeps page navigation outside the scrolling settings content", () => {
    renderControlCenter();
    const navigation = screen.getByRole("navigation", { name: "Control center pages" });
    const body = screen.getByRole("dialog").querySelector(".control-body")!;
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    body.scrollTop = 500;
    expect(body.contains(navigation)).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Usage" }));
    expect(screen.getByRole("button", { name: "Usage" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("textbox", { name: "Server URL" })).toBeInTheDocument();
  });

  it("requests an immediate refresh from the compact status row", () => {
    const onRefresh = vi.fn();
    renderControlCenter(onRefresh);
    fireEvent.click(screen.getByRole("button", { name: "Refresh quota" }));

    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("starts native window dragging from the control center header", () => {
    installPointerEvent();
    const onDrag = vi.fn();
    renderControlCenter(vi.fn(), vi.fn(), vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language: "en" }, vi.fn(), onDrag);
    const header = screen.getByRole("heading", { name: "Control center" }).closest("header");
    expect(header).not.toBeNull();

    fireEvent.pointerDown(header!, { button: 0 });

    expect(onDrag).toHaveBeenCalledTimes(1);
  });

  it("does not start dragging when the header close button is pressed", () => {
    const onDrag = vi.fn();
    renderControlCenter(vi.fn(), vi.fn(), vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language: "en" }, vi.fn(), onDrag);

    fireEvent.pointerDown(screen.getByRole("button", { name: "Close" }), { button: 0 });

    expect(onDrag).not.toHaveBeenCalled();
  });

  it("does not drag the window from the control center content", () => {
    installPointerEvent();
    const onDrag = vi.fn();
    renderControlCenter(vi.fn(), vi.fn(), vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language: "en" }, vi.fn(), onDrag);

    fireEvent.pointerDown(screen.getByRole("dialog"), { button: 0 });
    fireEvent.pointerDown(screen.getByText("Codex Cockpit"), { button: 0 });
    fireEvent.click(screen.getByRole("button", { name: "Usage" }));
    fireEvent.pointerDown(screen.getByRole("status"), { button: 0 });

    expect(onDrag).not.toHaveBeenCalled();
  });

  it.each(["linux", "windows", "macos"])("only pre-focuses editable fields on Linux (%s)", (platform) => {
    document.documentElement.dataset.platform = platform;
    installPointerEvent();
    const onDrag = vi.fn();
    renderControlCenter(vi.fn(), vi.fn(), vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language: "en" }, vi.fn(), onDrag);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const input = screen.getByRole("textbox", { name: "Server URL" });
    const pointer = new window.PointerEvent("pointerdown", { button: 0, bubbles: true, cancelable: true });
    fireEvent(input, pointer);
    if (platform === "linux") expect(input).toHaveFocus();
    else expect(input).not.toHaveFocus();
    expect(pointer.defaultPrevented).toBe(false);
    expect(onDrag).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Usage" }));
    expect(screen.getByRole("button", { name: "Usage" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("textbox", { name: "Server URL" })).toBeInTheDocument();
  });

  it("opens the Codex Resets history from the status row", () => {
    const onOpenCodexResets = vi.fn();
    renderControlCenter(vi.fn(), vi.fn(), vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language: "en" }, onOpenCodexResets);
    fireEvent.click(screen.getByRole("button", { name: "Open Codex Resets" }));

    expect(onOpenCodexResets).toHaveBeenCalledTimes(1);
  });

  it.each(["en", "zh-CN"] as const)("omits the risk website while preserving actions in %s", (language) => {
    const onRefresh = vi.fn();
    const onOpenCodexResets = vi.fn();
    renderControlCenter(onRefresh, vi.fn(), vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language }, onOpenCodexResets);
    expect(screen.queryByRole("button", { name: /Risk website|风险网站/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^(Open|打开) Codex Resets$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^(Refresh quota|刷新额度)$/ }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onOpenCodexResets).toHaveBeenCalledTimes(1);
  });

  it("keeps Liquid Glass opt-in on Mac and saves an enable request", () => {
    const platform = vi.spyOn(window.navigator, "platform", "get").mockReturnValue("MacIntel");
    const onPreferences = vi.fn();
    renderControlCenter(vi.fn(), onPreferences, vi.fn(), { ...DEFAULT_WIDGET_PREFERENCES, language: "en" });
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const liquidGlass = screen.getByRole("checkbox", { name: "Liquid Glass" });
    expect(liquidGlass).not.toBeChecked();
    fireEvent.click(liquidGlass);
    expect(onPreferences).toHaveBeenLastCalledWith(expect.objectContaining({ capsuleLiquidGlass: true }));
    platform.mockRestore();
  });

  it("applies the essential appearance and behavior preferences", () => {
    const onPreferences = vi.fn();
    const preferences: WidgetPreferences = { ...DEFAULT_WIDGET_PREFERENCES, language: "en" };
    renderControlCenter(vi.fn(), onPreferences, vi.fn(), preferences);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));

    fireEvent.click(screen.getByRole("radio", { name: /^System$/i }));
    expect(onPreferences).toHaveBeenCalledWith(expect.objectContaining({ appearanceMode: "system" }));

    fireEvent.click(screen.getByRole("radio", { name: /^Dark$/i }));
    expect(onPreferences).toHaveBeenCalledWith(expect.objectContaining({ appearanceMode: "dark" }));

    fireEvent.click(screen.getByRole("checkbox", { name: "Background blur" }));
    expect(onPreferences).toHaveBeenCalledWith(expect.objectContaining({ backgroundBlur: false }));

    fireEvent.click(screen.getByRole("radio", { name: "中文" }));
    expect(onPreferences).toHaveBeenCalledWith(expect.objectContaining({ language: "zh-CN" }));

    expect(screen.queryByRole("checkbox", { name: "Keep expanded" })).not.toBeInTheDocument();

    const reminder = screen.getByRole("checkbox", { name: "Daily comfort reminder" });
    expect(reminder).toBeChecked();
    fireEvent.click(reminder);
    expect(onPreferences).toHaveBeenCalledWith(expect.objectContaining({ comfortReminderEnabled: false }));

    fireEvent.change(screen.getByRole("slider", { name: "Text size" }), { target: { value: "1.3" } });
    expect(onPreferences).toHaveBeenCalledWith(expect.objectContaining({ fontScale: 1.3 }));
  });

  it("keeps the text scale range between 100% and 200%", () => {
    renderControlCenter();
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const slider = screen.getByRole("slider", { name: "Text size" });
    expect(slider).toHaveAttribute("min", "1");
    expect(slider).toHaveAttribute("max", "2");
  });

  it("reports font-size slider drag boundaries", () => {
    installPointerEvent();
    const onSliderInteraction = vi.fn();
    renderControlCenter(vi.fn(), vi.fn(), onSliderInteraction);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    const slider = screen.getByRole("slider", { name: "Text size" });
    Object.assign(slider, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => true });

    fireEvent.pointerDown(slider, { button: 0, pointerId: 4 });
    fireEvent.pointerUp(slider, { pointerId: 4 });

    expect(onSliderInteraction).toHaveBeenNthCalledWith(1, true);
    expect(onSliderInteraction).toHaveBeenLastCalledWith(false);
  });
});
