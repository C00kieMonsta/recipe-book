import { z } from "zod";
export const PRICE_SUPPLIERS = ["Barn", "Terroirist", "Delhaize", "Notenschop", "Vds"] as const;
export const supplierPriceLinkSchema = z.object({
  ingredientId: z.string().min(1), supplier: z.enum(PRICE_SUPPLIERS),
  url: z.string().url().max(1000),
  productSku: z.string().trim().max(100).optional(),
  shopifyVariantId: z.string().regex(/^[1-9]\d{0,15}$/).optional(),
  quantity: z.number().positive().max(100000),
  unit: z.enum(["€/kg", "€/l", "€/pièce", "€/botte"]),
  vatRate: z.union([z.literal(0), z.literal(6), z.literal(12), z.literal(21)]),
  taxIncluded: z.boolean(),
}).strict();
export type SupplierPriceLinkInput = z.infer<typeof supplierPriceLinkSchema>;
export interface SupplierPriceLink extends SupplierPriceLinkInput {
  linkId: string; updatedAt: string;
  quote?: { productName: string; packagePrice: number; price: number; fetchedAt: string };
  error?: string;
}
export interface SupplierProductCandidate {
  name: string;
  url: string;
  productSku?: string;
  quantity?: number;
  unit?: "€/kg" | "€/l" | "€/pièce" | "€/botte";
  packagePrice?: number;
  taxIncluded: boolean;
}
export interface SupplierDiscoveryResult {
  candidates: SupplierProductCandidate[];
  message?: string;
}
export const supplierDiscoverySchema = z.object({ ingredientId: z.string().min(1), supplier: z.enum(PRICE_SUPPLIERS) }).strict();
