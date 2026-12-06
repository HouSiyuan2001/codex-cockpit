import { invoke } from "@tauri-apps/api/core";
import { useState } from "react";
import { isTauri } from "../lib/bridge";
import type { PetActivity, PetProvider } from "../lib/useTaskPetActivity";

const providers = [
  { id: "codex", name: "Codex", initialState: "running", windowCount: 2 },
  { id: "claude", name: "Claude Code", initialState: "sleeping", windowCount: 1 },
  { id: "gemini", name: "Gemini", initialState: "complete", windowCount: 3 },
] as const;
const states = ["running", "complete", "sleeping", "waiting", "unknown"] as const;
const labels = {
  en: { running: "Running", complete: "Finished", sleeping: "Sleeping", waiting: "Waiting for you", unknown: "Status unknown" },
  zh: { running: "运行中", complete: "已完成", sleeping: "睡觉中", waiting: "等待你操作", unknown: "状态未知" },
};

type PetState = (typeof states)[number];

export function TaskPetPreview({ english, enabled, simulate, activity }: {
  english: boolean;
  enabled: Record<PetProvider, boolean>;
  simulate: boolean;
  activity: PetActivity;
}) {
  const [selection, setSelection] = useState<Partial<Record<PetProvider, PetState>>>({});
  const canOpenApp = !simulate && isTauri();
  return (
    <div className="task-pet-preview" role="group" aria-label={simulate ? (english ? "Simulated task status" : "模拟任务状态") : (english ? "Pets" : "宠物")}>
      {providers.filter(({ id }) => enabled[id]).map(({ id, name, initialState, windowCount }) => {
        const activeWindows = simulate
          ? (selection[id] ?? initialState) === "running" ? windowCount : 0
          : activity[id]?.running ?? null;
        let state: PetState = "unknown";
        if (simulate) state = selection[id] ?? initialState;
        else if (activeWindows !== null && activity[id]?.celebrate) state = "complete";
        else if (activeWindows === 0) state = "sleeping";
        else if (activeWindows !== null) state = "running";
        const statusLabel = labels[english ? "en" : "zh"][state];
        const countLabel = activeWindows ? (english ? ` · ${activeWindows} active ${activeWindows === 1 ? "window" : "windows"}` : ` · ${activeWindows} 个窗口`) : "";
        const description = `${name} · ${statusLabel}${countLabel}`;
        const contents = (
          <>
            <span className="task-pet-body" aria-hidden="true"><span className="task-pet-sprite" /></span>
            {activeWindows !== null && activeWindows > 0 && <span className="task-pet-count" aria-hidden="true">{activeWindows}</span>}
            {state === "sleeping" && <span className="task-pet-sleep" aria-hidden="true">z</span>}
            {state === "complete" && <span className="task-pet-spark" aria-hidden="true">✦</span>}
            {state === "waiting" && <span className="task-pet-wait" aria-hidden="true">!</span>}
          </>
        );
        const attributes = { className: "task-pet", "data-pet": id, "data-state": state, "aria-label": description };
        if (canOpenApp) {
          const appName = id === "gemini" ? "Antigravity" : id === "claude" ? "Claude" : name;
          const action = english ? `Open ${appName}` : `打开 ${appName}`;
          const accessibleName = `${description} · ${action}`;
          return (
            <button key={id} type="button" {...attributes} aria-label={accessibleName}
              onClick={() => void invoke("open_task_pet_app", { provider: id }).catch(() => undefined)}>
              {contents}
            </button>
          );
        }
        if (!simulate) return <div key={id} role="img" {...attributes}>{contents}</div>;
        return (
          <button key={id} type="button" {...attributes}
            onClick={() => setSelection(previous => ({ ...previous, [id]: states[(states.indexOf(state) + 1) % states.length] }))}>
            {contents}
          </button>
        );
      })}
    </div>
  );
}
