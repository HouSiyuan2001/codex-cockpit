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

const EMPTY_ACTIVITY: PetActivity = {};
const ACTIVE_POLL_MS = 750;
const IDLE_POLL_MS = 1500;

function sameActivity(previous: PetActivity, next: PetActivity): boolean {
  return providers.every((provider) =>
    previous[provider]?.running === next[provider]?.running
    && previous[provider]?.completedAt === next[provider]?.completedAt
    && previous[provider]?.celebrate === next[provider]?.celebrate);
}

export function useTaskPetActivity(enabled: boolean): PetActivity {
  const [activity, setActivity] = useState<PetActivity>(EMPTY_ACTIVITY);

  useEffect(() => {
    if (!enabled || !isTauri()) {
      setActivity(EMPTY_ACTIVITY);
      return;
    }
    const lastCompletion: Partial<Record<PetProvider, number>> = {};
    const celebrateUntil: Partial<Record<PetProvider, number>> = {};
    let initialized = false;
    let canceled = false;
    let timer: number | undefined;

    async function poll() {
      let delay = IDLE_POLL_MS;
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
          const celebrate = (celebrateUntil[provider] ?? 0) > now;
          next[provider] = { ...status, celebrate };
          if ((status.running ?? 0) > 0 || celebrate) delay = ACTIVE_POLL_MS;
        }
        initialized = true;
        setActivity(previous => sameActivity(previous, next) ? previous : next);
      } catch {
        if (!canceled) setActivity(EMPTY_ACTIVITY);
      } finally {
        if (!canceled) timer = window.setTimeout(poll, delay);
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
