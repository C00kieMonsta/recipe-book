export const UNITS_QTY = ["g", "pièce", "ml", "botte"] as const;
export type UnitQty = (typeof UNITS_QTY)[number];

export interface RecipeIngredient {
  ingredientId: string;
  qty: number;
  unit: UnitQty;
  lossPct: number;
}

export interface RecipePricing {
  surPlace: { coef: number; tva: number };
  takeAway: { coef: number; tva: number };
  chosenPrice: { surPlace: number; takeAway: number };
}

export interface RecipePhoto {
  key: string;
  label: string;
  url?: string;
}

/** A separately schedulable component of a recipe, such as dough or mousse. */
export interface RecipePreparation {
  preparationId: string;
  name: string;
  daysBefore: number;
  description?: string;
  /** Minutes for one recipe batch. The planner reserves a worker for the full duration. */
  durationMinutes?: number;
  resource?: "bench" | "oven" | "stove";
  dependsOn?: string[];
  /** Percentage of each recipe ingredient used by this preparation. */
  ingredientShares?: Record<string, number>;
}

export interface Recipe {
  recipeId: string;
  name: string;
  nameLower: string;
  // The primary category also supplies the default course for event lines.
  category?: string;
  categories?: string[];
  /** Retained for historical event lines after replacement in the recipe catalogue. */
  mergedIntoRecipeId?: string;
  // Legacy « Format », mirrored to category on write so old CSV exports and scripts keep a value.
  type: string;
  portions: number;
  portionWeight: number;
  // Legacy; read by recipeCategoryOf when category is absent, never written again.
  defaultCourse?: string;
  description?: string;
  reheatingInstructions?: string;
  techniques: string[];
  preparations?: RecipePreparation[];
  ingredients: RecipeIngredient[];
  photos: RecipePhoto[];
  pricing: RecipePricing;
  createdAt: string;
  updatedAt: string;
}

export interface RecipeKey {
  recipeId: string;
}
