import { z } from "zod";
import { CHRISTMAS_PRODUCTS, type ChristmasProductId } from "../entities/christmas-order";
const productIds = CHRISTMAS_PRODUCTS.map(p => p.id) as [ChristmasProductId, ...ChristmasProductId[]];
const date = z.string().regex(/^2026-12-(0[1-9]|[12][0-9]|3[01])$/);
const short = z.string().trim().max(300);
const details = z.string().trim().max(4000);
export const christmasOrderSchema = z.object({
  clientName: short.min(1),
  orderedAt: z.string().regex(/^2026-\d{2}-\d{2}$/).or(z.literal("")),
  pickupDate: date.or(z.literal("")),
  pickupTime: short,
  email: short,
  phone: short,
  invoice: z.enum(["yes", "no", "unknown"]),
  billingDetails: details,
  notes: details,
  status: z.enum(["review", "confirmed", "collected", "cancelled"]),
  lines: z.array(z.object({ productId: z.enum(productIds), quantity: z.number().int().positive().max(10000) }).strict()).max(15),
  sourceKey: z.string().trim().min(1).max(200).optional(),
  sourceMessageId: z.string().trim().regex(/^[A-Za-z0-9_-]+$/).max(100).optional(),
}).strict().superRefine((o, ctx) => {
  if (new Set(o.lines.map(l => l.productId)).size !== o.lines.length) ctx.addIssue({ code: "custom", path: ["lines"], message: "Produit en double" });
  if ((o.status === "confirmed" || o.status === "collected") && (!o.pickupDate || !o.lines.length)) ctx.addIssue({ code: "custom", message: "Date de retrait et produits nécessaires à la confirmation" });
});
export const christmasOrderUpdateSchema = z.object({ order: christmasOrderSchema, expectedUpdatedAt: z.string().min(1) }).strict();
