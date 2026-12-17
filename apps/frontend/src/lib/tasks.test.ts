import { isMorningCuttingTask, recipeCuttingSteps } from "./tasks";

describe("morning cutting", () => {
  it("finds planned cuts and obvious manual tasks across events", () => {
    expect(isMorningCuttingTask({ label: "Découpe du matin · 1,85 kg de butternut" })).toBe(true);
    expect(isMorningCuttingTask({ label: "Émincer les champignons" })).toBe(true);
    expect(isMorningCuttingTask({ label: "Crumble · Tailler le panais" })).toBe(true);
    expect(isMorningCuttingTask({ label: "Cuire les grenailles" })).toBe(false);
  });

  it("honours explicit selection, even after an edit or a move", () => {
    expect(isMorningCuttingTask({ label: "Légumes pour le buffet", morningCutting: true })).toBe(true);
    expect(isMorningCuttingTask({ label: "Trancher le pain au service", morningCutting: false })).toBe(false);
  });

  it("identifies cutting instructions in recipe steps without treating cooked steps as cuts", () => {
    const rootVegetables = "**Tailler les légumes.** Carottes et panais en dés.";
    const leafyVegetables = "**Farce.** Blanchir les blettes, les presser et hacher.";
    expect(recipeCuttingSteps([rootVegetables, "Rôtir les champignons.", leafyVegetables])).toEqual([rootVegetables, leafyVegetables]);
  });
});
