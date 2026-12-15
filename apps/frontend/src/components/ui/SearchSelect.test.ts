import { sortMatches } from "./SearchSelect";

const recipes = [
  { value: "vitello", label: "Vitello Tonnato", detail: "Buffet, Noël 2026" },
  { value: "tartare", label: "Tartare de bœuf", detail: "Apéritif, Noël 2026" },
  { value: "plateau", label: "Buffet de desserts", detail: "Dessert" },
];

it("searches all option categories when enabled and prioritizes recipe names", () => {
  expect(sortMatches(recipes, "buffet", true).map((recipe) => recipe.value)).toEqual(["plateau", "vitello"]);
  expect(sortMatches(recipes, "noel 2026", true)).toEqual([recipes[1], recipes[0]]);
  expect(sortMatches(recipes, "tartare aperitif", true)).toEqual([recipes[1]]);
});

it("matches only labels unless detail search is enabled", () => {
  expect(sortMatches(recipes, "buffet")).toEqual([recipes[2]]);
});
