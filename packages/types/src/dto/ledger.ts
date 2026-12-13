import { z } from "zod";
import {
  isoDate,
  money,
  moneyNonnegative,
  vatRate,
  yearMonth,
} from "./primitives";

const paymentMethodSchema = z.enum([
  "virement",
  "cash",
  "bancontact",
  "payconiq",
  "autre",
]);

const vatIdentity = (e: {
  htva: number;
  totalTvac: number;
  vatAmount: number;
  roundingAdjustment?: number;
}) =>
  Math.abs(e.htva + e.vatAmount + (e.roundingAdjustment ?? 0) - e.totalTvac) <
  0.011;

export const ledgerVatLineSchema = z
  .object({ rate: vatRate, base: money, amount: money })
  .strict();
export const ledgerPurchaseItemSchema = z
  .object({
    lineId: z.string().min(1).max(80),
    label: z.string().trim().min(1).max(200),
    quantity: z.number().nonnegative().nullable(),
    unit: z.string().max(40).nullable(),
    htva: money.nullable(),
  })
  .strict();
const vatBreakdownIdentity = (e: {
  htva: number;
  vatAmount: number;
  vatLines?: { rate: number; base: number; amount: number }[];
}) =>
  !e.vatLines ||
  (new Set(e.vatLines.map((line) => line.rate)).size === e.vatLines.length &&
    Math.abs(e.vatLines.reduce((sum, line) => sum + line.base, 0) - e.htva) <
      0.011 &&
    Math.abs(
      e.vatLines.reduce((sum, line) => sum + line.amount, 0) - e.vatAmount,
    ) < 0.011);

const base = {
  date: isoDate,
  label: z.string().min(1).trim(),
  description: z.string().trim().optional(),
  eventIds: z.array(z.string()).optional(),
  clientId: z.string().optional(),
  number: z.string().trim().optional(),
  totalTvac: money,
  htva: money,
  vatRate,
  vatAmount: money,
  roundingAdjustment: money.optional(),
  vatLines: z.array(ledgerVatLineSchema).min(1).max(4).optional(),
  vatUnallocated: z.boolean().optional(),
  paymentStatus: z.enum(["unknown", "confirmed"]).optional(),
};

export const salesEntrySchema = z
  .object({
    ...base,
    book: z.literal("ventes"),
    kind: z.enum([
      "facture",
      "acompte",
      "comptoir",
      "bon_cadeau",
      "note_de_credit",
      "commission",
      "ca_mensuel",
      "autre",
    ]),
    prestationType: z.string().optional(),
    refEntryId: z.string().optional(),
    paid: z.boolean().default(false),
    reversed: z.boolean().optional(),
    paymentMethod: paymentMethodSchema.optional(),
    paidAt: isoDate.optional(),
    km: z.number().nonnegative().optional(),
  })
  .strict();

export const purchaseEntrySchema = z
  .object({
    ...base,
    book: z.literal("achats"),
    kind: z.enum(["mp", "personnel", "autre"]),
    dueDate: isoDate.optional(),
    expenseCategory: z.enum(["materiel", "frais_generaux"]).optional(),
    creditNote: z.boolean().optional(),
    odooNumber: z.string().trim().min(1).max(120).optional(),
    supplierReference: z.string().trim().min(1).max(120).optional(),
    supplierStatus: z.enum(["draft", "posted", "paid", "partial"]).optional(),
    supplier: z.string().optional(),
    purchaseItems: z.array(ledgerPurchaseItemSchema).max(1000).optional(),
    personName: z.string().optional(),
    hourlyRate: moneyNonnegative.optional(),
    shifts: z
      .array(z.object({ date: isoDate, hours: z.number().positive() }).strict())
      .optional(),
  })
  .strict();

const signRule = (e: {
  kind: string;
  totalTvac: number;
  htva: number;
  vatAmount: number;
  number?: string;
  creditNote?: boolean;
}) =>
  e.kind === "note_de_credit" || e.creditNote === true
    ? e.totalTvac <= 0 && e.htva <= 0 && e.vatAmount <= 0 && !!e.number
    : e.totalTvac >= 0 && e.htva >= 0 && e.vatAmount >= 0;

export const createLedgerEntrySchema = z
  .discriminatedUnion("book", [salesEntrySchema, purchaseEntrySchema])
  .refine(vatIdentity, "HTVA + TVA doit égaler TVAC")
  .refine(
    vatBreakdownIdentity,
    "La ventilation TVA doit correspondre aux totaux",
  )
  .refine(signRule, "montants négatifs réservés aux notes de crédit")
  .refine((e) => e.book !== "ventes" || !e.reversed || (!e.paid && e.kind === "facture" && !e.paidAt && !e.paymentMethod), "Une facture extournée n'est pas un paiement");
export type CreateLedgerEntryRequest = z.infer<typeof createLedgerEntrySchema>;

export const patchLedgerEntrySchema = z
  .object({
    paid: z.boolean(),
    paymentMethod: paymentMethodSchema.nullable(),
    paidAt: isoDate.nullable(),
    description: z.string().trim(),
    dueDate: isoDate.nullable(),
    // Set only using an actual supplier balance, e.g. a posted Odoo export.
    amountDue: moneyNonnegative,
    expenseCategory: z.enum(["materiel", "frais_generaux"]).nullable(),
    expectedUpdatedAt: z.string().min(1),
  })
  .partial()
  .strict();
export type PatchLedgerEntryRequest = z.infer<typeof patchLedgerEntrySchema>;

export const purchaseImportItemSchema = z.object({
  entry: purchaseEntrySchema,
  amountDue: moneyNonnegative.optional(),
}).strict().refine(({entry, amountDue}) => createLedgerEntrySchema.safeParse(entry).success && !!entry.number && !!entry.supplier && !!entry.supplierStatus && !entry.creditNote && entry.totalTvac > 0 && (entry.supplierStatus === "draft" ? amountDue === undefined : amountDue !== undefined && amountDue <= entry.totalTvac && (entry.supplierStatus === "paid" ? amountDue === 0 : amountDue > 0)), "Facture fournisseur ou solde Odoo invalide");
export type PurchaseImportItem = z.infer<typeof purchaseImportItemSchema>;
export const purchaseImportSchema = z.object({items:z.array(purchaseImportItemSchema).min(1).max(50)}).strict();
export type PurchaseImportResult = { number:string; state:"created"|"updated"|"unchanged"|"conflict"; entryId?:string; reason?:string };

export const lockMonthSchema = z
  .object({
    ym: yearMonth,
    mpSource: z.enum(["calcule", "achats", "saisi"]).optional(),
    rawMaterial: moneyNonnegative.optional(),
    note: z.string().trim().optional(),
  })
  .strict()
  .refine(
    (v) => v.mpSource !== "saisi" || v.rawMaterial !== undefined,
    "montant requis pour la source saisie",
  );
export type LockMonthRequest = z.infer<typeof lockMonthSchema>;

export const unlockMonthSchema = z
  .object({ ym: yearMonth, reason: z.string().trim().min(1) })
  .strict();
export type UnlockMonthRequest = z.infer<typeof unlockMonthSchema>;

// One invoice from an external export (Odoo); a credit note keeps negative amounts.
export const importLedgerRowSchema = z
  .object({
    number: z.string().trim().min(1).max(40),
    date: isoDate,
    label: z.string().trim().min(1).max(120),
    htva: money,
    vatRate,
    vatAmount: money,
    roundingAdjustment: money.optional(),
    vatLines: z.array(ledgerVatLineSchema).min(1).max(4).optional(),
    vatUnallocated: z.boolean().optional(),
    totalTvac: money,
    paid: z.boolean().default(false),
    paidAt: isoDate.optional(),
    prestationType: z.string().optional(),
    reversed: z.boolean().optional(),
    paymentStatus: z.enum(["unknown", "confirmed"]).optional(),
  })
  .strict()
  .refine(vatIdentity, "HTVA + TVA doit égaler TVAC")
  .refine(
    vatBreakdownIdentity,
    "La ventilation TVA doit correspondre aux totaux",
  )
  .refine((e) => !e.reversed || (!e.paid && e.totalTvac >= 0 && !e.paidAt), "Une facture extournée n'est pas un paiement");
export type ImportLedgerRow = z.infer<typeof importLedgerRowSchema>;

export const importLedgerSchema = z
  .object({ rows: z.array(importLedgerRowSchema).min(1).max(2000) })
  .strict();
export type ImportLedgerRequest = z.infer<typeof importLedgerSchema>;
// Alias kept so both names resolve.
export const importLedgerRequestSchema = importLedgerSchema;

// What the document model reads from one invoice file; null when a field is unreadable.
export const extractedInvoiceSchema = z
  .object({
    issuerName: z.string().max(120).nullable(),
    issuerVat: z.string().max(20).nullable(),
    recipientName: z.string().max(120).nullable(),
    recipientVat: z.string().max(20).nullable(),
    number: z.string().max(40).nullable(),
    // YYYY-MM-DD when the model is sure, else null.
    date: z.string().nullable(),
    dueDate: z.string().nullable(),
    currency: z.string().max(3).nullable(),
    totalTvac: z.number().nullable(),
    htva: z.number().nullable(),
    vatAmount: z.number().nullable(),
    roundingAdjustment: z.number().nullable().optional(),
    vatLines: z.array(
      z.object({ rate: z.number(), base: z.number(), amount: z.number() }),
    ),
    kindGuess: z.enum(["facture", "note_de_credit", "acompte", "autre"]),
    paid: z.boolean().nullable(),
    confidence: z.number().min(0).max(1),
    remarks: z.string().max(300).nullable(),
    documentStatus: z.enum(["active", "reversed"]).nullable().optional(),
    paidAt: z.string().nullable().optional(),
    items: z
      .array(
        z
          .object({
            label: z.string().max(200),
            quantity: z.number().nonnegative().nullable(),
            unit: z.string().max(40).nullable(),
            htva: z.number().nullable(),
          })
          .strict(),
      )
      .max(1000)
      .optional(),
  })
  .strict();
export type ExtractedInvoice = z.infer<typeof extractedInvoiceSchema>;

export const inboxConfirmSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            inboxId: z.string().min(1),
            entry: createLedgerEntrySchema,
            replace: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1)
      .max(50),
  })
  .strict();
export type InboxConfirmRequest = z.infer<typeof inboxConfirmSchema>;

export interface InboxUpload {
  inboxId: string;
  name: string;
  contentType: string;
  size: number;
}

export type InboxFlagCode =
  | "vat_fixed"
  | "low_confidence"
  | "missing_number"
  | "missing_date"
  | "missing_amount"
  | "duplicate"
  | "locked_month"
  | "multi_rate"
  | "unknown_supplier"
  | "currency"
  | "reversed"
  | "duplicate_file";

export interface InboxFlag {
  code: InboxFlagCode;
  message: string;
  // Set on duplicate: the entry « Remplacer » would overwrite.
  entryId?: string;
}

export interface InboxProposal {
  inboxId: string;
  entry: CreateLedgerEntryRequest | null;
  flags: InboxFlag[];
  extracted: ExtractedInvoice;
}

export interface InboxBatchProposal {
  // Each invoice has its own uploaded document and can be confirmed independently.
  invoices: (InboxProposal & {
    name: string;
    size: number;
    pageStart?: number;
    pageEnd?: number;
  })[];
}

export type InboxConfirmResult =
  | { inboxId: string; ok: true; entryId: string }
  | { inboxId: string; ok: false; error: string };
