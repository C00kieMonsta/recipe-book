import { CHRISTMAS_PRODUCTS, christmasQuantities, recipeCategoriesOf, type ChristmasOrder, type ChristmasProductId, type ChristmasRecipeMapping, type Ingredient, type Recipe } from "@packages/types";
import { buildGroceryItemsFromRecipeLines } from "./grocery";

// Suggested composition for the 2026 catalogue. A user must check and save it before use.
// Multipliers are in recipe portions, not recipe batches; the grocery calculator divides by recipe yield.
const suggestions: Partial<Record<ChristmasProductId, [string, number][]>> = {
  signature: [
    ["Saumon mi-cuit en croûte de sésame, gel de ponzu", 4],
    ["Barquette de chicon, gorgonzola, poire confite, noix", 4],
    ["Tartelette de tartare de bœuf, crème de parmesan", 4],
    ["Bouchée au foie gras de canard et confit de figues", 4],
  ],
  tradition: [
    ["Pruneaux au lard croustillant", 4], ["Mini croque-monsieur au provolone, mayonnaise truffée", 4],
    ["Mini sausage rolls sauge et moutarde à l’ancienne", 4], ["Bouchées à la reine de mon enfance", 4],
    ["Mini quiches poireaux et lardons fumés", 4],
  ],
  "foie-gras-300": [["Foie gras de canard maison sous-vide", 6]],
  "foie-gras-600": [["Foie gras de canard maison sous-vide", 12]],
  "saumon-marine": [["Saumon mariné maison sous-vide", 4]],
  "saumon-fume": [["Saumon fumé artisanal sous-vide", 5]],
  croquettes: [["Croquettes de crevettes grises maison", 1]],
  huitres: [["Huîtres", 2]],
  gambas: [["Gambas rôties au beurre d’ail et citron, brunoise de légumes racines", 1]],
  vitello: [["Vitello tonnato, roquette, artichauts grillés, parmesan", 1]],
  volaille: [["Roulade de volaille fermière aux pistaches et citron, sauce persane", 1]],
  biche: [["Filet de biche rôti, sauce aux mûres et vin rouge", 1]],
  bar: [["Filet de bar rôti, sauce beurre champagne et citron", 1]],
  // The three vegetarian garnishes are distinct recipes; don't silently choose one.
  "buffet-froid": [
    ["Saumon fumé doux tranché main — buffet", 1], ["Pain toast brioché — buffet", 1],
    ["Gambas rôties, mayonnaise maison à l’ail — buffet", 1],
    ["Vitello tonnato, roquette, artichauts grillés, parmesan — buffet", 1],
    ["Magret de canard fumé maison, chicons, bleu doux, pomme verte, vinaigrette balsamique aux agrumes — buffet", 1],
    ["Salade de pommes de terre grenaille, crème moutardée et ail doux — buffet", 1],
    ["Carottes rôties au cumin et fenouil, tahini citron, grenade, pistaches et herbes — buffet", 1],
  ],
};

export function proposeChristmasMapping(recipes: Recipe[]): ChristmasRecipeMapping {
  const result: ChristmasRecipeMapping = {};
  for (const product of CHRISTMAS_PRODUCTS) {
    const components = suggestions[product.id];
    if (!components) continue;
    // Never silently keep an incomplete suggested tray/buffet, or guess when a name matches twice.
    const matched = components.map(([name, portionsPerUnit]) => {
      const matches = recipes.filter(recipe => recipe.name === name && recipeCategoriesOf(recipe).includes("Noël 2026"));
      return matches.length === 1 ? { recipeId: matches[0].recipeId, portionsPerUnit } : null;
    });
    if (matched.every(component => component !== null)) result[product.id] = matched;
  }
  return result;
}

export function christmasGroceryOrders(orders: ChristmasOrder[], date: string) {
  return orders.filter(o => (o.status === "confirmed" || o.status === "collected") && (!date || (date === "undated" ? !o.pickupDate : o.pickupDate === date)));
}

export function christmasGroceryPreview(orders: ChristmasOrder[], mapping: ChristmasRecipeMapping, recipes: Recipe[], ingredients: Ingredient[]) {
  const recipeById = new Map(recipes.map(recipe => [recipe.recipeId, recipe]));
  const ingredientById = new Map(ingredients.map(ingredient => [ingredient.ingredientId, ingredient]));
  const lines: { recipeId: string; portions: number }[] = [];
  const issues: string[] = [];
  for (const product of CHRISTMAS_PRODUCTS) {
    const quantity = christmasQuantities(orders, product.id);
    if (!quantity) continue;
    const components = mapping[product.id];
    if (!components?.length) { issues.push(`${product.name} : composition à définir.`); continue; }
    for (const { recipeId, portionsPerUnit } of components) {
      const recipe = recipeById.get(recipeId);
      if (!recipe || !Number.isFinite(portionsPerUnit) || portionsPerUnit <= 0 || portionsPerUnit > 10000) {
        issues.push(`${product.name} : recette ou nombre de portions invalide.`); continue;
      }
      if (!recipe.ingredients.length || recipe.ingredients.some(i => !ingredientById.has(i.ingredientId)) || !Number.isFinite(recipe.portions) || recipe.portions <= 0) {
        issues.push(`${product.name} : fiche « ${recipe.name} » incomplète (ingrédients ou rendement).`); continue;
      }
      lines.push({ recipeId, portions: quantity * portionsPerUnit });
    }
  }
  return { issues: [...new Set(issues)], items: buildGroceryItemsFromRecipeLines(lines, recipeById, ingredientById) };
}
