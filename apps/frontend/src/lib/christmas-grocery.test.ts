import type { ChristmasOrder, Ingredient, Recipe } from "@packages/types";
import { christmasGroceryOrders, christmasGroceryPreview, proposeChristmasMapping } from "./christmas-grocery";

const ingredient = { ingredientId: "fish", name: "Saumon", price: 10, unit: "€/kg", supplier: "Vds", storage: "fresh" } as Ingredient;
const batch = { recipeId: "fish-batch", name: "Saumon mariné maison sous-vide", category: "Noël 2026", portions: 20, ingredients: [{ ingredientId: "fish", qty: 1000, unit: "g", lossPct: 0 }] } as Recipe;
const single = { ...batch, recipeId: "another-recipe", portions: 1, ingredients: [{ ingredientId: "fish", qty: 60, unit: "g", lossPct: 0 }] } as Recipe;
const order = (id: string, status: ChristmasOrder["status"], pickupDate = "2026-12-24", quantity = 1): ChristmasOrder => ({ orderId: id, status, pickupDate, lines: [{ productId: "saumon-marine", quantity }], clientName: id } as ChristmasOrder);

describe("Christmas grocery generation", () => {
  it("includes only confirmed and collected orders for the chosen day, never review or cancelled", () => {
    const orders = [order("a", "confirmed"), order("b", "collected"), order("c", "review"), order("d", "cancelled"), order("e", "confirmed", "2026-12-25")];
    expect(christmasGroceryOrders(orders, "2026-12-24").map(o => o.orderId)).toEqual(["a", "b"]);
    expect(christmasGroceryOrders(orders, "").map(o => o.orderId)).toEqual(["a", "b", "e"]);
  });
  it("converts orders to recipe portions and combines shared ingredients across components", () => {
    const orders = [order("a", "confirmed", "2026-12-24", 3), order("b", "collected", "2026-12-24", 2)];
    const result = christmasGroceryPreview(orders, { "saumon-marine": [{ recipeId: batch.recipeId, portionsPerUnit: 4 }, { recipeId: single.recipeId, portionsPerUnit: 0.5 }] }, [batch, single], [ingredient]);
    expect(result.issues).toEqual([]);
    expect(result.items).toEqual([expect.objectContaining({ ingredientId: "fish", totalQty: 1150, unit: "g", storage: "fresh", supplier: "Vds" })]);
  });
  it("flags missing mappings, missing ingredient data and invalid quantities instead of silently creating incomplete lists", () => {
    const orders = [order("a", "confirmed")];
    expect(christmasGroceryPreview(orders, {}, [batch], [ingredient]).issues).toHaveLength(1);
    const mapping = { "saumon-marine": [{ recipeId: batch.recipeId, portionsPerUnit: 4 }] };
    expect(christmasGroceryPreview(orders, mapping, [batch], []).issues).toHaveLength(1);
    expect(christmasGroceryPreview(orders, mapping, [], [ingredient]).issues).toHaveLength(1);
    expect(christmasGroceryPreview(orders, { "saumon-marine": [{ recipeId: batch.recipeId, portionsPerUnit: 0 }] }, [batch], [ingredient]).issues).toHaveLength(1);
  });
  it("suggests only unambiguous recipes from the Christmas category, and leaves the vegetarian choice and incomplete plateaus unresolved", () => {
    expect(proposeChristmasMapping([batch])).toEqual({ "saumon-marine": [{ recipeId: batch.recipeId, portionsPerUnit: 4 }] });
    expect(proposeChristmasMapping([batch, { ...batch, recipeId: "duplicate" }])).toEqual({});
    expect(proposeChristmasMapping([{ ...batch, category: "Entrée" }])).toEqual({});
  });
  it("suggests the shared Buffet and Noël vitello for the Christmas menu", () => {
    const vitello = { ...single, name: "Vitello Tonnato", category: "Buffet", categories: ["Buffet", "Noël 2026"] };
    const merged = { ...vitello, recipeId: "old-vitello", mergedIntoRecipeId: vitello.recipeId };
    expect(proposeChristmasMapping([vitello, merged]).vitello).toEqual([{ recipeId: vitello.recipeId, portionsPerUnit: 1 }]);
  });
});
