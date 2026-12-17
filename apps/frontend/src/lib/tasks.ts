import type { AppEvent } from "@packages/types";

export const MORNING_CUTTING_TITLE = "Mise en place du matin et découpe";
export const MORNING_CUTTING_PREFIX = "Découpe du matin · ";

const CUTTING_ACTION = /^(?:(?:finir de|commencer a|puis)\s+)?(?:decoupe(?:r)?|taill(?:e|er|age)|coup(?:e|er)|trancher|detailler|eminc(?:er|age)|cisel(?:er|age)|hach(?:er|age)|epluch(?:er|age)|epepiner|equeuter|effeuiller|parer|raper|lever les supremes|passer (?:a|sur) la mandoline)\b/i;

function normalizedAction(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/^[\s*#\d.)–-]+/, "").trim();
}

export function isMorningCuttingTask(task: { label: string; morningCutting?: boolean }): boolean {
  return task.morningCutting ?? (
    task.label.startsWith(MORNING_CUTTING_PREFIX) ||
    task.label.split(/\s+·\s+/).some((part) => CUTTING_ACTION.test(normalizedAction(part)))
  );
}

export function morningCuttingLabel(label: string): string {
  return label.startsWith(MORNING_CUTTING_PREFIX) ? label.slice(MORNING_CUTTING_PREFIX.length) : label;
}

// Techniques are free text. Surface identifiable cutting instructions for review,
// without treating whole-recipe ingredient totals as quantities for a specific step.
export function recipeCuttingSteps(techniques: readonly string[]): string[] {
  return techniques.filter((step) => normalizedAction(step)
    .split(/(?:[.!?;:,]\s+|\n|\s+[—–]\s+|\s+(?:et|puis)\s+)/)
    .some((clause) => CUTTING_ACTION.test(normalizedAction(clause))));
}

// Default event for a new task on a day: same day first, then the nearest after, then the nearest before.
export function defaultTaskEventId(events: Pick<AppEvent, "eventId" | "date">[], date: string): string {
  const sameDay = events.find((e) => e.date === date);
  if (sameDay) return sameDay.eventId;
  const after = events.filter((e) => e.date > date).sort((a, b) => a.date.localeCompare(b.date));
  if (after.length) return after[0].eventId;
  const before = events.filter((e) => e.date < date).sort((a, b) => b.date.localeCompare(a.date));
  if (before.length) return before[0].eventId;
  return "";
}
