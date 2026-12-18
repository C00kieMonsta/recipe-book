import type { AppEvent } from "@packages/types";
import { stripStepMarkup } from "@packages/types";

export const MORNING_CUTTING_TITLE = "Mise en place du matin et découpe";
export const MORNING_CUTTING_PREFIX = "Découpe du matin · ";
export const COOKING_TASK_PREFIX = "Cuisson · ";

const RECIPE_PATH = /^(?:https?:\/\/[^\s/]+)?(\/recipes\/([\w-]+))$/i;

export function splitTaskRecipeNotes(notes: string) {
  const lines = notes.trimEnd().split(/\r?\n/);
  const references: { label?: string; url: string; path: string; recipeId: string }[] = [];
  let end = lines.length;
  while (end > 0) {
    const parts = lines[end - 1].split(" · ").map((part) => part.trim());
    const label = RECIPE_PATH.test(parts[0]) ? undefined : parts.shift();
    const links = parts.map((url) => ({ url, match: url.match(RECIPE_PATH) }));
    if (!links.length || links.some(({ match }) => !match)) break;
    references.unshift(...links.flatMap(({ url, match }) => match ? [{
      label: links.length === 1 ? label : undefined, url, path: match[1], recipeId: match[2],
    }] : []));
    end--;
  }
  return { text: lines.slice(0, end).join("\n").trimEnd(), links: lines.slice(end).join("\n"), references };
}

const CUTTING_ACTION = /^(?:(?:finir de|commencer a|puis)\s+)?(?:decoupe(?:r)?|taill(?:e|er|age)|coup(?:e|er)|trancher|detailler|eminc(?:er|age)|cisel(?:er|age)|hach(?:er|age)|epluch(?:er|age)|epepiner|equeuter|effeuiller|parer|raper|lever les supremes|passer (?:a|sur) la mandoline)\b/i;
const COOKING_ACTION = /^(?:(?:faire|laisser|finir de|commencer a|puis)\s+)?(?:cuire|precuire|cuisson|rotir|braiser|blanchir|pocher|saisir|colorer|confire|frire|rechauffer|enfourner|carameliser|torrefier|mijoter|griller|faire revenir|revenir|reduire|faire suer|suer|porter a ebullition)\b/i;
const COOKING_TASK = /^(?:lancer\b.*\bcuisson\b|produire\b.*\bfoie gras\b|preparer\b.*\b(?:carottes confites|chicons braises|fenouil roti|pommes aux airelles|jus miso|sauce aux mures|sauce champagne-citron|presse de pommes de terre))\b/i;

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

export function isCookingTask(task: { label: string; morningCutting?: boolean }): boolean {
  if (isMorningCuttingTask(task)) return false;
  return task.label.split(/\s+·\s+/).some((part) => {
    const label = normalizedAction(part);
    return COOKING_ACTION.test(label) || COOKING_TASK.test(label);
  });
}

export function recipeCookingSteps(techniques: readonly string[]): string[] {
  return techniques.filter((step) => normalizedAction(stripStepMarkup(step))
    .split(/(?:[.!?;:,]\s+|\n|\s+[—–]\s+|\s+(?:et|puis)\s+)/)
    .some((clause) => COOKING_ACTION.test(normalizedAction(clause))));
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
