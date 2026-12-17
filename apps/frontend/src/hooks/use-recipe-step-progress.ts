import { useRef, useState } from "react";
import type { PatchEventLineRequest, PrepStatus, Recipe, RecipeStepProgress } from "@packages/types";
import { stepFingerprint } from "@packages/types";
import { useToast } from "./use-toast";

type StepUpdate = NonNullable<PatchEventLineRequest["preparationStep"]>;

export interface SharedStepProgress {
  key: string;
  progress?: RecipeStepProgress;
  save?: (step: StepUpdate) => Promise<unknown>;
}

const NEXT_STATUS: Record<PrepStatus, PrepStatus> = { todo: "doing", doing: "done", done: "todo" };

function readProgress(key: string): RecipeStepProgress {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

export function useRecipeStepProgress(recipe: Recipe | null, shared?: SharedStepProgress) {
  const { toast } = useToast();
  const key = `recipe-book:step-progress:${recipe?.recipeId ?? ""}`;
  const [local, setLocal] = useState(() => ({ key, progress: readProgress(key) }));
  const [pendingKey, setPendingKey] = useState<string>();
  const busy = useRef(new Set<string>());
  const localProgress = local.key === key ? local.progress : readProgress(key);
  const progress = shared ? shared.progress : localProgress;

  const status = (index: number): PrepStatus => {
    const entry = progress?.[index];
    const step = recipe?.techniques[index];
    return entry && step !== undefined && entry.fingerprint === stepFingerprint(step) ? entry.status : "todo";
  };

  const advance = async (index: number) => {
    const step = recipe?.techniques[index];
    if (step === undefined) return;
    const update: StepUpdate = { index, fingerprint: stepFingerprint(step), status: NEXT_STATUS[status(index)] };

    if (shared) {
      if (!shared.save || busy.current.has(shared.key)) return;
      busy.current.add(shared.key);
      setPendingKey(shared.key);
      try {
        await shared.save(update);
      } catch {
        toast({ title: "Statut de l’étape non enregistré", description: "Actualisez la fiche si l’étape a été modifiée, puis réessayez.", variant: "destructive" });
      } finally {
        busy.current.delete(shared.key);
        setPendingKey((current) => current === shared.key ? undefined : current);
      }
      return;
    }

    const next = { ...localProgress };
    if (update.status === "todo") delete next[index];
    else next[index] = { fingerprint: update.fingerprint, status: update.status };
    setLocal({ key, progress: next });
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch { /* The checklist remains available while this view is open. */ }
  };

  return { status, advance, disabled: !!shared && (!shared.save || shared.key === pendingKey) };
}
