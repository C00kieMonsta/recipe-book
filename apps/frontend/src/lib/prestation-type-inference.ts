import type { PrestationTypeSetting } from "@packages/types";

function normalizePrestationText(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function inferPrestationType(label: string, types: PrestationTypeSetting[]): string | undefined {
  const normalizedLabel = ` ${normalizePrestationText(label)} `;
  if (!normalizedLabel.trim()) return undefined;
  const matches = types.filter((type) => {
    const candidates = [type.label, type.key.replace(/_/g, " ")]
    if (type.key === "walking_cocktail") candidates.push("walking", "cocktail");
    const normalizedCandidates = candidates
      .map(normalizePrestationText)
      .filter((candidate) => candidate.length >= 4);
    return normalizedCandidates.some((candidate) => normalizedLabel.includes(` ${candidate} `));
  });
  return matches.length === 1 ? matches[0].key : undefined;
}
