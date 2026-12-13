import type { GroceryListItem } from "../entities/grocery-list";
import type { SupplierPriceLink } from "../dto/supplier-prices";

export const BARN_ORIGIN = "https://the-barn-biomarket.myshopify.com";
export interface BarnProduct {
  title: string;
  url: string;
  variants: { id: string; title: string; sku?: string; priceCents: number; available: boolean }[];
}
export interface BarnSearchResult {
  candidates: { name: string; url: string }[];
  message?: string;
}
export interface BarnBasketLine {
  variantId: string;
  name: string;
  ingredients: string[];
  required: number;
  packSize: number;
  unit: string;
  packs: number;
  surplus: number;
  priceCents: number;
}
export interface BarnBasketPreview {
  lines: BarnBasketLine[];
  issues: { ingredientId: string; name: string; message: string }[];
  totalCents: number;
  cartUrl: string | null;
  checkedAt: string;
}

/** Fixed origin and product paths only: never forward credentials or arbitrary URLs. */
export function barnProductUrl(raw: string): string {
  const url = new URL(raw);
  const match = url.pathname.match(/^\/(?:[a-z]{2}\/)?(?:collections\/[a-zA-Z0-9-]+\/)?products\/([a-zA-Z0-9-]+)(?:\.js)?\/?$/);
  if (url.origin !== BARN_ORIGIN || url.username || url.password || !match) {
    throw new Error("Utilisez une fiche produit du site The Barn.");
  }
  return `${BARN_ORIGIN}/products/${match[1]}`;
}

export function basketQuantity(quantity: number, unit: string, priceUnit: string): number | null {
  const conversions: Record<string, Record<string, number>> = {
    "€/kg": { g: 0.001, kg: 1 },
    "€/l": { ml: 0.001, cl: 0.01, l: 1 },
    "€/pièce": { pièce: 1, pièces: 1 },
    "€/botte": { botte: 1, bottes: 1 },
  };
  const factor = conversions[priceUnit]?.[unit];
  return factor === undefined || !Number.isFinite(quantity) || quantity < 0 ? null : quantity * factor;
}

/** Read-only plan. Repeated preparation never adds to a remote basket. */
export async function prepareBarnBasket(
  items: GroceryListItem[],
  links: SupplierPriceLink[],
  product: (url: string) => Promise<BarnProduct>,
): Promise<BarnBasketPreview> {
  const groups = new Map<string, BarnBasketLine>();
  const issues: BarnBasketPreview["issues"] = [];
  for (const item of items) {
    if (item.supplier !== "Barn" || item.checked) continue;
    const needed = Math.max(0, item.totalQty - (item.haveQty ?? 0));
    if (needed === 0) continue;
    try {
      const link = links.find(l => l.ingredientId === item.ingredientId && l.supplier === "Barn");
      if (!link) throw new Error("Choisissez un produit et son conditionnement.");
      if (!Number.isFinite(link.quantity) || link.quantity <= 0) throw new Error("Conditionnement invalide.");
      const required = basketQuantity(needed, item.unit, link.unit);
      if (required === null) throw new Error("Unité incompatible avec le conditionnement. Vérifiez la liaison.");
      const p = await product(barnProductUrl(link.url));
      const variant = p.variants.find(v => v.id === link.shopifyVariantId);
      if (!variant) throw new Error("Choisissez la variante exacte du produit.");
      if (!variant.available) throw new Error("Produit indisponible chez The Barn.");
      const previous = groups.get(variant.id);
      if (previous && (previous.packSize !== link.quantity || previous.unit !== link.unit.replace("€/", ""))) {
        // Do not hand off any basket when two mappings disagree about the same pack.
        throw new Error("Conditionnements contradictoires pour ce produit. Vérifiez les liaisons.");
      }
      groups.set(variant.id, {
        variantId: variant.id,
        name: `${p.title}${variant.title === "Default Title" ? "" : ` · ${variant.title}`}`,
        ingredients: [...(previous?.ingredients ?? []), item.name],
        required: (previous?.required ?? 0) + required,
        packSize: link.quantity,
        unit: link.unit.replace("€/", ""),
        packs: 0, surplus: 0, priceCents: variant.priceCents,
      });
    } catch (error) {
      issues.push({ ingredientId: item.ingredientId, name: item.name, message: error instanceof Error ? error.message : "Catalogue indisponible." });
    }
  }
  const lines = [...groups.values()].sort((a, b) => a.variantId.localeCompare(b.variantId)).map(line => {
    const packs = Math.ceil(Number((line.required / line.packSize).toPrecision(12)));
    return { ...line, packs, surplus: Math.max(0, packs * line.packSize - line.required) };
  });
  const tooLarge = lines.some(l => !Number.isSafeInteger(l.packs) || l.packs > 9999) || lines.length > 100;
  if (tooLarge) issues.push({ ingredientId: "", name: "Panier", message: "Quantités trop importantes pour un lien panier. Vérifiez la liste." });
  return {
    lines, issues,
    totalCents: lines.reduce((sum, line) => sum + line.packs * line.priceCents, 0),
    cartUrl: lines.length && !issues.length ? `${BARN_ORIGIN}/cart/${lines.map(l => `${l.variantId}:${l.packs}`).join(",")}?storefront=true` : null,
    checkedAt: new Date().toISOString(),
  };
}
