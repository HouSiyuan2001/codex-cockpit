import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { isTauri } from "./bridge";

export type PetProvider = "codex" | "claude" | "gemini";
const providers: PetProvider[] = ["codex", "claude", "gemini"];

type Activity = {
  running: number | null;
  completedAt: number | null;
};

export type PetActivity = Partial<Record<PetProvider, Activity & { celebrate: boolean }>>;

export function useTaskPetActivity(enabled: boolean): PetActivity {
  const [activity, setActivity] = useState<PetActivity>({});

  useEffect(() => {
    if (!enabled || !isTauri()) {
      setActivity({});
      return;
    }
    const lastCompletion: Partial<Record<PetProvider, number>> = {};
    const celebrateUntil: Partial<Record<PetProvider, number>> = {};
    let initialized = false;
    let canceled = false;
    let timer: number | undefined;

    async function poll() {
      try {
        const snapshot = await invoke<Record<PetProvider, Activity>>("get_task_pet_activity");
        if (canceled) return;
        const now = Date.now();
        const next: PetActivity = {};
        for (const provider of providers) {
          const status = snapshot[provider];
          const completedAt = status.completedAt ?? 0;
          const previous = lastCompletion[provider] ?? 0;
          if (initialized && completedAt > previous && now - completedAt < 2500) {
            celebrateUntil[provider] = now + 1100;
          }
          lastCompletion[provider] = Math.max(previous, completedAt);
          next[provider] = { ...status, celebrate: (celebrateUntil[provider] ?? 0) > now };
        }
        initialized = true;
        setActivity(next);
      } catch {
        if (!canceled) setActivity({});
      } finally {
        if (!canceled) timer = window.setTimeout(poll, 750);
      }
    }
    void poll();
    return () => {
      canceled = true;
      window.clearTimeout(timer);
    };
  }, [enabled]);

  return activity;
}
