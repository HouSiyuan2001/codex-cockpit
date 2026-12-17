// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { TaskPetPreview } from "./TaskPetPreview";

afterEach(cleanup);

it("shows unknown activity as sleeping and preserves active window counts", () => {
  render(<TaskPetPreview
    english={false}
    enabled={{ codex: true, claude: true, gemini: true }}
    simulate={false}
    activity={{
      codex: { running: 0, completedAt: null, celebrate: false },
      claude: { running: null, completedAt: null, celebrate: true },
      gemini: { running: 2, completedAt: null, celebrate: false },
    }}
  />);
  const claude = screen.getByRole("img", { name: "Claude Code · 睡觉中" });
  expect(claude).toHaveAttribute("data-state", "sleeping");
  expect(within(claude).getByText("z")).toBeVisible();
  expect(claude.querySelector(".task-pet-count, .task-pet-spark")).toBeNull();
  expect(screen.getByRole("img", { name: "Codex · 睡觉中" })).toHaveAttribute("data-state", "sleeping");
  const gemini = screen.getByRole("img", { name: "Gemini · 运行中 · 2 个窗口" });
  expect(gemini).toHaveAttribute("data-state", "running");
  expect(within(gemini).getByText("2")).toBeVisible();
});
