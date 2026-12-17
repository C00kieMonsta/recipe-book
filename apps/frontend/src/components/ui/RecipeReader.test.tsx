import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Recipe } from "@packages/types";
import RecipeReader from "./RecipeReader";

it("keeps a recipe's three-state checklist after reopening and separates another recipe", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  const recipe: Recipe = {
    recipeId: "crumble",
    name: "Crumble",
    nameLower: "crumble",
    type: "Buffet",
    category: "Accompagnement",
    portions: 1,
    portionWeight: 150,
    ingredients: [],
    techniques: ["Tailler les légumes", "Cuire le crumble"],
    photos: [],
    pricing: { surPlace: { coef: 4, tva: 12 }, takeAway: { coef: 3, tva: 6 }, chosenPrice: { surPlace: 0, takeAway: 0 } },
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const render = (recipeId: string) => act(() => root.render(
    <RecipeReader key={recipeId} recipe={{ ...recipe, recipeId }} portions={1} ingredientById={new Map()} />,
  ));
  const firstStep = () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  try {
    render("crumble");
    expect(firstStep().getAttribute("aria-checked")).toBe("false");
    await act(async () => firstStep().click());
    expect(firstStep().getAttribute("aria-checked")).toBe("mixed");
    await act(async () => firstStep().click());
    expect(firstStep().getAttribute("aria-checked")).toBe("true");

    render("gambas");
    expect(firstStep().getAttribute("aria-checked")).toBe("false");
    render("crumble");
    expect(firstStep().getAttribute("aria-checked")).toBe("true");
    await act(async () => firstStep().click());
    expect(firstStep().getAttribute("aria-checked")).toBe("false");
  } finally {
    act(() => root.unmount());
    host.remove();
    localStorage.removeItem("recipe-book:step-progress:crumble");
  }
});
