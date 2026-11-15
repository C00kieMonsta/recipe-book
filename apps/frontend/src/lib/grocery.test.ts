import type { AppEvent, Ingredient, Recipe } from "@packages/types";
import { buildGroceryItems, defaultGroceryStorage } from "./grocery";

describe("defaultGroceryStorage", () => {
  it("classifies common fresh and dry ingredients", () => {
    expect(defaultGroceryStorage("Fromage de chèvre frais")).toBe("fresh");
    expect(defaultGroceryStorage("Farine de blé")).toBe("dry");
  });

  it("leaves unfamiliar names unclassified for a person to choose", () => {
    expect(defaultGroceryStorage("Perlimpinpin")).toBe("unclassified");
  });
});


describe("saved ingredient classification", () => {
  it("uses the stored choice, including an explicit unclassified choice, in future lists", () => {
    const events = [{ eventId: "e", date: "2026-11-16", recipes: [{ recipeId: "r", portions: 2 }] }] as AppEvent[];
    const recipes = new Map([["r", { recipeId: "r", portions: 1, ingredients: [{ ingredientId: "milk", qty: 250, unit: "ml" }] } as Recipe]]);
    const ingredient = { ingredientId: "milk", name: "Lait", price: 1, unit: "€/l", supplier: "Barn" } as Ingredient;
    for (const storage of ["fresh", "dry", "unclassified"] as const) {
      const items = buildGroceryItems(events, recipes, new Map([["milk", { ...ingredient, storage }]]));
      expect(items[0]).toMatchObject({ storage, totalQty: 500 });
    }
    expect(defaultGroceryStorage("Lait")).toBe("dry");
    expect(defaultGroceryStorage("Céréales")).toBe("dry");
  });
});
