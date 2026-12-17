import { isCookingTask, isMorningCuttingTask, recipeCookingSteps, recipeCuttingSteps } from "./tasks";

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

describe("daily cooking", () => {
  it("finds planned cooking without including cutting and packing tasks", () => {
    expect(isCookingTask({ label: "Cuisson · Lot du 19" })).toBe(true);
    expect(isCookingTask({ label: "Lancer à 8 h la cuisson J−2 de 4 volailles" })).toBe(true);
    expect(isCookingTask({ label: "Préparer 39 portions de carottes confites" })).toBe(true);
    expect(isCookingTask({ label: "Crumble · Cuire au Leventi" })).toBe(true);
    expect(isCookingTask({ label: "Découpe du matin · Préparer des carottes confites" })).toBe(false);
    expect(isCookingTask({ label: "Conditionner les volailles cuites" })).toBe(false);
  });

  it("recognizes heat instructions under a recipe step heading", () => {
    const press = "**Pressé de pommes de terre — cuire.** Couvrir et cuire au Leventi.";
    const sauce = "**Jus.** Faire réduire doucement.";
    expect(recipeCookingSteps(["Tailler les légumes.", press, sauce, "Dresser sur assiette."])).toEqual([press, sauce]);
  });
});
