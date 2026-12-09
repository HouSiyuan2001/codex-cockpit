// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { getProjectUsage, getTokeiUsage } from "./tokeiBridge";
import { createUsagePreview, type ProjectUsageSnapshot } from "./tokeiUsage";
import { useComfortUsage } from "./useComfortUsage";

vi.mock("./tokeiBridge", () => ({ getProjectUsage: vi.fn(), getTokeiUsage: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

const ready: ProjectUsageSnapshot = {
  status: "ready",
  deviceId: "test-device",
  updatedAt: "2026-12-09T00:00:00Z",
  coverage: "local",
  scannedFiles: 1,
  pricingSource: "test",
  pricingUpdatedAt: null,
  projects: [],
  warnings: [],
};

it("recovers a busy startup scan and retries partial history without polling every second", async () => {
  vi.useFakeTimers();
  vi.mocked(getTokeiUsage).mockResolvedValue(createUsagePreview());
  vi.mocked(getProjectUsage)
    .mockRejectedValueOnce(new Error("collector_busy"))
    .mockResolvedValueOnce({ ...ready, status: "partial", warnings: ["scan_limit"] })
    .mockResolvedValue(ready);
  const { result } = renderHook(() => useComfortUsage(true));
  await act(() => vi.advanceTimersByTimeAsync(4_999));
  expect(getProjectUsage).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(getProjectUsage).toHaveBeenCalledTimes(2);
  await act(() => vi.advanceTimersByTimeAsync(5_000));
  expect(getProjectUsage).toHaveBeenCalledTimes(3);
  expect(result.current.localDeviceId).toBe("test-device");
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(getProjectUsage).toHaveBeenCalledTimes(3);
});
