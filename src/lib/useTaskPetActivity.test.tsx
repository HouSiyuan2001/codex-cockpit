// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useTaskPetActivity } from "./useTaskPetActivity";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./bridge", () => ({ isTauri: () => true }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("keeps idle reports stable while updating running and completion states", async () => {
  vi.useFakeTimers();
  const idle = { running: 0, completedAt: null };
  const unknown = { running: null, completedAt: null };
  const report = { codex: idle, claude: unknown, gemini: unknown };
  const fetch = vi.mocked(invoke);
  fetch.mockImplementation(async () => structuredClone(report));
  const { result, rerender } = renderHook(({ enabled }) => useTaskPetActivity(enabled), {
    initialProps: { enabled: true },
  });
  await act(async () => {});
  const first = result.current;
  expect(first.codex?.running).toBe(0);
  await act(() => vi.advanceTimersByTimeAsync(1_500));
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(result.current).toBe(first);

  fetch.mockResolvedValueOnce({ ...report, codex: { ...idle, running: 2 } });
  await act(() => vi.advanceTimersByTimeAsync(1_500));
  expect(result.current.codex?.running).toBe(2);

  const completed = { ...report, codex: { running: 0, completedAt: Date.now() } };
  fetch.mockResolvedValue(completed);
  await act(() => vi.advanceTimersByTimeAsync(750));
  expect(result.current.codex?.celebrate).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(1_500));
  expect(result.current.codex?.celebrate).toBe(false);

  rerender({ enabled: false });
  fetch.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(3_000));
  expect(result.current).toEqual({});
  expect(fetch).not.toHaveBeenCalled();
});
