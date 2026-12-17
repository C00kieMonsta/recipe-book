import { Link } from "react-router-dom";
import type { Recipe } from "@packages/types";
import { recipeCookingSteps, recipeCuttingSteps } from "@/lib/tasks";

interface RecipeStageLine {
  eventId: string;
  lineId: string;
  recipeId: string;
  eventName?: string;
  dateLabel?: string;
  portions: number;
  prepStatus?: string;
}

export default function RecipeStageReferences({ lines, recipes, from, kind = "cutting" }: {
  lines: readonly RecipeStageLine[];
  recipes: ReadonlyMap<string, Recipe>;
  from: string;
  kind?: "cutting" | "cooking";
}) {
  const stepsFor = kind === "cooking" ? recipeCookingSteps : recipeCuttingSteps;
  const title = kind === "cooking" ? "Cuissons dans les recettes" : "Découpes à vérifier dans les recettes";
  const entries = lines.flatMap((line) => {
    if (line.prepStatus === "done") return [];
    const recipe = recipes.get(line.recipeId);
    if (!recipe) return [];
    const steps = stepsFor(recipe.techniques);
    return steps.length ? [{ line, recipe, steps }] : [];
  });
  if (!entries.length) return null;

  return (
    <section className="mt-5 border-t border-divider pt-3" aria-label={title}>
      <h4 className="font-semibold">{title}</h4>
      <ul className="mt-1 divide-y divide-divider">
        {entries.map(({ line, recipe, steps }) => (
          <li key={`${line.eventId}:${line.lineId}`}>
            <details className="rounded px-2 py-2 hover:bg-hover">
              <summary className="cursor-pointer">
                <span className="font-medium">{recipe.name}</span>
                <span className="text-sm text-muted-foreground"> · {line.portions} portions{line.eventName ? ` · ${line.eventName}` : ""}{line.dateLabel ? ` · ${line.dateLabel}` : ""}</span>
              </summary>
              <ul className="ml-4 mt-2 list-disc space-y-1 text-sm">
                {steps.map((step, index) => <li key={index} className="whitespace-pre-wrap">{step.replace(/\*\*/g, "")}</li>)}
              </ul>
              <Link to={`/events/${line.eventId}/lines/${line.lineId}`} state={{ from }} className="ml-4 mt-2 inline-block text-sm text-primary underline">
                Ouvrir la fiche et ses quantités
              </Link>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
