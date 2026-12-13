import { z } from "zod";
import { isoDate } from "./primitives";
export const invoicePriceImportSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            supplier: z.string().trim().min(1).max(200),
            number: z.string().trim().min(1).max(120),
            date: isoDate,
            label: z.string().trim().min(1).max(200),
            quantity: z.number().positive().max(1000000),
            unit: z.string().trim().min(1).max(40),
            htva: z.number().positive().max(10000000),
          })
          .strict(),
      )
      .min(1)
      .max(2000),
  })
  .strict();
export const invoicePriceApplySchema = z
  .object({
    sourceId: z.string().min(1).max(100),
    fingerprint: z.string().length(64),
    ingredientId: z.string().min(1),
    quantity: z.number().positive().max(1000000),
    expectedPrice: z.number().nonnegative(),
    expectedUpdatedAt: z.string().min(1),
  })
  .strict();
