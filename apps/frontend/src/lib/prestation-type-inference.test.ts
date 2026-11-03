import { DEFAULT_PRESTATION_TYPES } from "@packages/types";
import { inferPrestationType } from "@/lib/prestation-type-inference";

describe("inferPrestationType", () => {
  it("matches one configured prestation despite accents and punctuation", () => {
    expect(inferPrestationType("Facture walking / cocktail du 12 octobre", DEFAULT_PRESTATION_TYPES)).toBe("walking_cocktail");
    expect(inferPrestationType("Facture walking du 12 octobre", DEFAULT_PRESTATION_TYPES)).toBe("walking_cocktail");
    expect(inferPrestationType("Menu à emporter", DEFAULT_PRESTATION_TYPES)).toBe("menu_a_emporter");
  });

  it("leaves an unclear or conflicting label for manual selection", () => {
    expect(inferPrestationType("Facture octobre", DEFAULT_PRESTATION_TYPES)).toBeUndefined();
    expect(inferPrestationType("Buffet à emporter, puis buffet avec service", DEFAULT_PRESTATION_TYPES)).toBeUndefined();
  });
});
